//! Linux: mọi thứ nói chuyện với X11 và GNOME Shell.

use std::sync::{
    Arc, Mutex,
    atomic::{AtomicBool, AtomicU32, Ordering},
};

use gtk::{gio, prelude::{GtkWindowExt, WidgetExt}};
use raw_window_handle::{HasWindowHandle, RawWindowHandle};
use tauri::WebviewWindow;
use x11rb::{
    connection::Connection,
    protocol::{
        Event,
        composite::ConnectionExt as _,
        randr::ConnectionExt as _,
        shape::{self, ConnectionExt as _},
        xfixes::{self, ConnectionExt as _},
        xinput::{self, ConnectionExt as _},
        xproto::*,
    },
    rust_connection::RustConnection,
    wrapper::ConnectionExt as _,
};

use super::{
    ALREADY_RUNNING, InputState, Mode, Picture, Rect, Result, Surroundings, lock, premultiply, x11_cursor::Classifier,
};

/// Ctrl+Alt+M: bật / tạm dừng.
const HOTKEY: u32 = 'm' as u32;

#[derive(Default)]
struct SpriteState {
    picture: Option<Picture>,
    pixmap: Pixmap,
    shown: bool,
    x: i32,
    y: i32,
}

/// Cửa sổ trong suốt chỉ chứa một tấm hình do phía TypeScript vẽ sẵn.
struct Sprite {
    window: Window,
    state: Mutex<SpriteState>,
}

pub struct Desktop {
    conn: RustConnection,
    root: Window,
    gc: Gcontext,
    input: Mutex<InputState>,
    mode: Mutex<Mode>,
    cursor_hidden: Mutex<bool>,
    cat: AtomicU32,
    frames: AtomicU32,
    /// Lớp phủ mà GNOME Shell vẽ toàn bộ giao diện của nó lên.
    overlay: Window,
    stages: Mutex<Vec<Window>>,
    /// Shell đang chiếm màn hình (Overview, khoá màn hình, chụp màn hình, Alt+Tab…).
    shell_modal: AtomicBool,
    /// Extension đang giữ cho mèo và dấu chân hiện trong Overview.
    shown_in_overview: AtomicBool,
    paw: Sprite,
    paw_down: Sprite,
    yarn: Sprite,
    active_window: Atom,
    wm_state: Atom,
    wm_fullscreen: Atom,
}

impl Desktop {
    pub fn open() -> Result<Self> {
        if std::env::var_os("WAYLAND_DISPLAY").is_some() {
            return Err("Miu Cursor chỉ chạy trên phiên X11: Wayland không cho ứng dụng theo dõi chuột toàn màn hình.\n\
                 Hãy đăng xuất, bấm biểu tượng bánh răng và chọn “Ubuntu on Xorg”.\n\
                 Miu Cursor only runs in an X11 session: sign out and pick “Ubuntu on Xorg”.".into());
        }
        let (conn, screen_index) = x11rb::connect(None)?;
        let screen = conn.setup().roots[screen_index].clone();
        let root = screen.root;

        // Giữ một selection làm "khoá", tránh chạy hai con mèo cùng lúc
        let claim = conn.intern_atom(false, b"_MIU_CURSOR_RUNNING")?.reply()?.atom;
        if conn.get_selection_owner(claim)?.reply()?.owner != x11rb::NONE {
            return Err(ALREADY_RUNNING.into());
        }

        conn.xfixes_query_version(5, 0)?.reply()?;
        // Từ 2.1 trở đi mới nhận được sự kiện thô cả khi ứng dụng khác đang giữ chuột
        let xi = conn.xinput_xi_query_version(2, 2)?.reply()?;
        if (xi.major_version, xi.minor_version) < (2, 1) {
            return Err("X server quá cũ: cần XInput 2.1 trở lên.".into());
        }

        let visual = screen
            .allowed_depths
            .iter()
            .filter(|d| d.depth == 32)
            .flat_map(|d| &d.visuals)
            .find(|v| v.class == VisualClass::TRUE_COLOR)
            .ok_or("Màn hình không hỗ trợ cửa sổ trong suốt.")?
            .visual_id;
        let colormap = conn.generate_id()?;
        conn.create_colormap(ColormapAlloc::NONE, colormap, root, visual)?;

        let sprite = |name: &[u8]| -> Result<Sprite> {
            let window = conn.generate_id()?;
            conn.create_window(
                32, window, root, 0, 0, 1, 1, 0, WindowClass::INPUT_OUTPUT, visual,
                &CreateWindowAux::new()
                    .background_pixel(0)
                    .border_pixel(0)
                    .colormap(colormap)
                    .override_redirect(1),
            )?;
            conn.change_property8(PropMode::REPLACE, window, AtomEnum::WM_NAME, AtomEnum::STRING, name)?;
            Ok(Sprite { window, state: Mutex::default() })
        };
        let (paw, paw_down, yarn) = (sprite(b"miu-paw")?, sprite(b"miu-paw-down")?, sprite(b"miu-yarn")?);
        conn.set_selection_owner(paw.window, claim, x11rb::CURRENT_TIME)?;
        let gc = conn.generate_id()?;
        conn.create_gc(gc, paw.window, &CreateGCAux::new())?;

        conn.composite_query_version(0, 4)?.reply()?;
        let overlay = conn.composite_get_overlay_window(root)?.reply()?.overlay_win;

        let atom = |name: &[u8]| -> Result<Atom> { Ok(conn.intern_atom(false, name)?.reply()?.atom) };
        let (active_window, wm_state, wm_fullscreen) =
            (atom(b"_NET_ACTIVE_WINDOW")?, atom(b"_NET_WM_STATE")?, atom(b"_NET_WM_STATE_FULLSCREEN")?);

        Ok(Self {
            conn, root, gc, paw, paw_down, yarn, active_window, wm_state, wm_fullscreen, overlay,
            stages: Mutex::default(),
            shell_modal: AtomicBool::new(false),
            shown_in_overview: AtomicBool::new(false),
            input: Mutex::default(),
            mode: Mutex::default(),
            cursor_hidden: Mutex::default(),
            cat: AtomicU32::new(0),
            frames: AtomicU32::new(0),
        })
    }

    /// Nhận cửa sổ con vật do Tauri tạo, biến nó thành lớp nổi rồi cho hiện.
    pub fn adopt_cat(self: &Arc<Self>, window: &WebviewWindow) -> Result<()> {
        // Cửa sổ override-redirect: trình quản lý cửa sổ không đụng vào, nên đặt được ở mọi vị trí
        let gtk_window = window.gtk_window()?;
        gtk_window.set_accept_focus(false);
        gtk_window.realize();
        let surface = gtk_window.window().ok_or("Cửa sổ con vật chưa được tạo")?;
        surface.set_override_redirect(true);
        let RawWindowHandle::Xlib(handle) = window.window_handle()?.as_raw() else {
            return Err("Cửa sổ con vật không phải cửa sổ X11".into());
        };
        self.cat.store(handle.window as u32, Ordering::Relaxed);
        window.show()?;
        // Chuột bấm xuyên qua con vật
        surface.input_shape_combine_region(&gtk::cairo::Region::create(), 0, 0);
        self.follow_overview();
        Ok(())
    }

    /// Nghe extension GNOME (gnome-extension/) báo con vật có đang hiện trong Overview hay không.
    fn follow_overview(self: &Arc<Self>) {
        let bus = match gio::bus_get_sync(gio::BusType::Session, gio::Cancellable::NONE) {
            Ok(bus) => bus,
            Err(error) => return eprintln!("Không nối được D-Bus: {error}"),
        };
        let desktop = self.clone();
        let subscription = bus.subscribe_to_signal(
            None,
            Some("com.nham.MiuCursor.Shell"),
            Some("OverviewShown"),
            Some("/com/nham/MiuCursor"),
            None,
            gio::DBusSignalFlags::NONE,
            move |signal| {
                if let Some((shown,)) = signal.parameters.get::<(bool,)>() {
                    drop(desktop.set_shown_in_overview(shown));
                }
            },
        );
        // Nghe suốt vòng đời ứng dụng
        std::mem::forget(subscription);
    }

    /// X tự hiện lại con trỏ khi ứng dụng thoát, không phải làm gì.
    pub fn close(&self) {}

    /// Vòng lặp nghe sự kiện, chạy trên luồng riêng tới khi mất kết nối X.
    pub fn listen(&self, on_hotkey: impl Fn()) -> Result<()> {
        let conn = &self.conn;
        let theme = x11rb::resource_manager::new_from_default(conn)?
            .get_string("Xcursor.theme", "Xcursor.Theme")
            .map(str::to_owned)
            .or_else(|| std::env::var("XCURSOR_THEME").ok())
            .unwrap_or_else(|| "default".into());
        let classifier = Classifier::new(&theme);
        if std::env::var_os("MIU_DEBUG").is_some() {
            eprintln!("bộ con trỏ {theme:?}: {} hình", classifier.len());
        }

        conn.xinput_xi_select_events(
            self.root,
            &[xinput::EventMask {
                deviceid: xinput::Device::ALL_MASTER.into(),
                mask: vec![
                    xinput::XIEventMask::RAW_MOTION
                        | xinput::XIEventMask::RAW_BUTTON_PRESS
                        | xinput::XIEventMask::RAW_BUTTON_RELEASE
                        | xinput::XIEventMask::RAW_KEY_PRESS,
                ],
            }],
        )?;
        conn.xfixes_select_cursor_input(self.root, xfixes::CursorNotifyMask::DISPLAY_CURSOR)?;
        self.read_shell()?;
        self.grab_hotkey()?;
        self.read_cursor(&classifier)?;
        self.read_pointer()?;
        conn.flush()?;

        loop {
            let mut next = Some(conn.wait_for_event()?);
            let (mut pointer, mut cursor, mut shell) = (false, false, false);
            // Gộp mọi sự kiện đang chờ, chuột 1000 Hz cũng chỉ hỏi vị trí một lần
            while let Some(event) = next {
                match event {
                    Event::XinputRawMotion(_) | Event::XinputRawButtonRelease(_) => pointer = true,
                    Event::XinputRawButtonPress(e) => {
                        pointer = true;
                        let mut input = lock(&self.input);
                        match e.detail {
                            1 => input.left += 1,
                            2 => input.middle += 1,
                            3 => input.right += 1,
                            4 => input.scroll -= 1,
                            5 => input.scroll += 1,
                            _ => {}
                        }
                    }
                    Event::XinputRawKeyPress(_) => lock(&self.input).keys += 1,
                    Event::XfixesCursorNotify(_) => cursor = true,
                    Event::FocusIn(_) | Event::FocusOut(_) => shell = true,
                    Event::KeyPress(_) => on_hotkey(),
                    _ => {}
                }
                next = conn.poll_for_event()?;
            }
            if shell {
                self.read_shell()?;
            }
            if cursor {
                self.read_cursor(&classifier)?;
            }
            if pointer {
                self.read_pointer()?;
            }
            conn.flush()?;
        }
    }

    fn grab_hotkey(&self) -> Result<()> {
        let setup = self.conn.setup();
        let first = setup.min_keycode;
        let map = self.conn.get_keyboard_mapping(first, setup.max_keycode - first + 1)?.reply()?;
        let per_key = usize::from(map.keysyms_per_keycode).max(1);
        let Some(index) = map.keysyms.chunks(per_key).position(|syms| syms.first() == Some(&HOTKEY)) else {
            return Ok(());
        };
        let code = first + index as u8;
        // CapsLock và NumLock cũng là modifier nên phải đăng ký đủ tổ hợp
        for extra in [ModMask::default(), ModMask::LOCK, ModMask::M2, ModMask::LOCK | ModMask::M2] {
            self.conn.grab_key(
                false, self.root, ModMask::CONTROL | ModMask::M1 | extra, code, GrabMode::ASYNC, GrabMode::ASYNC,
            )?;
        }
        Ok(())
    }

    fn read_pointer(&self) -> Result<()> {
        let p = self.conn.query_pointer(self.root)?.reply()?;
        let bit = |mask: KeyButMask, value: u8| if p.mask.contains(mask) { value } else { 0 };
        {
            let mut input = lock(&self.input);
            (input.x, input.y) = (p.root_x.into(), p.root_y.into());
            input.buttons =
                bit(KeyButMask::BUTTON1, 1) | bit(KeyButMask::BUTTON2, 2) | bit(KeyButMask::BUTTON3, 4);
        }
        self.sync_pointer()
    }

    fn read_cursor(&self, classifier: &Classifier) -> Result<()> {
        let image = self.conn.xfixes_get_cursor_image_and_name()?.reply()?;
        let name = String::from_utf8_lossy(&image.name);
        let kind = Classifier::by_name(&name)
            .unwrap_or_else(|| classifier.by_image(image.width, image.height, &image.cursor_image));
        lock(&self.input).kind = kind;
        if std::env::var_os("MIU_DEBUG").is_some() {
            eprintln!("con trỏ {name:?} {}x{} -> {kind:?}", image.width, image.height);
        }
        self.sync_pointer()
    }

    /// Shell chiếm màn hình bằng cách giành focus bàn phím về cửa sổ "sân khấu" của nó, là con của
    /// lớp phủ. Lúc đó nó có thể đã che hoặc tắt cửa sổ của ta, nên phải trả con trỏ thật.
    fn read_shell(&self) -> Result<()> {
        let stages = self.conn.query_tree(self.overlay)?.reply()?.children;
        {
            // GNOME Shell khởi động lại thì sân khấu là cửa sổ mới, phải đăng ký lại
            let mut watched = lock(&self.stages);
            if *watched != stages {
                for &stage in &stages {
                    let aux = ChangeWindowAttributesAux::new().event_mask(EventMask::FOCUS_CHANGE);
                    self.conn.change_window_attributes(stage, &aux)?;
                }
                watched.clone_from(&stages);
            }
        }
        let focus = self.conn.get_input_focus()?.reply()?.focus;
        self.shell_modal.store(stages.contains(&focus), Ordering::Relaxed);
        self.sync_pointer()
    }

    fn set_shown_in_overview(&self, shown: bool) -> Result<()> {
        self.shown_in_overview.store(shown, Ordering::Relaxed);
        self.sync_pointer()?;
        self.conn.flush()?;
        Ok(())
    }

    /// Đặt dấu chân đúng chỗ và ẩn/hiện con trỏ gốc cho khớp với chế độ hiện tại.
    fn sync_pointer(&self) -> Result<()> {
        let (input, mode) = (*lock(&self.input), *lock(&self.mode));
        let ready = lock(&self.paw.state).picture.is_some() && lock(&self.paw_down.state).picture.is_some();
        let covered = self.shell_modal.load(Ordering::Relaxed) && !self.shown_in_overview.load(Ordering::Relaxed);
        let replace = mode.active && mode.replace && ready && !covered && input.kind.replaceable();
        if std::env::var_os("MIU_DEBUG").is_some() && *lock(&self.cursor_hidden) != replace {
            eprintln!("{} (Shell chiếm màn hình: {covered})", if replace { "dấu chân" } else { "con trỏ thật" });
        }
        let pressed = input.buttons != 0;
        self.place(&self.paw, input.x, input.y, replace && !pressed)?;
        self.place(&self.paw_down, input.x, input.y, replace && pressed)?;

        let mut hidden = lock(&self.cursor_hidden);
        if *hidden != replace {
            // X tự hiện lại con trỏ nếu ứng dụng thoát hay bị kill, vì lệnh ẩn gắn với kết nối này
            if replace {
                self.conn.xfixes_hide_cursor(self.root)?;
            } else {
                self.conn.xfixes_show_cursor(self.root)?;
            }
            *hidden = replace;
        }
        Ok(())
    }

    fn place(&self, sprite: &Sprite, x: i32, y: i32, visible: bool) -> Result<()> {
        let mut state = lock(&sprite.state);
        let Some(picture) = state.picture else { return Ok(()) };
        if visible && (!state.shown || (state.x, state.y) != (x, y)) {
            let aux = ConfigureWindowAux::new()
                .x(x - i32::from(picture.hot_x))
                .y(y - i32::from(picture.hot_y));
            self.conn.configure_window(sprite.window, &aux)?;
            (state.x, state.y) = (x, y);
        }
        if visible != state.shown {
            if visible {
                self.conn.configure_window(sprite.window, &ConfigureWindowAux::new().stack_mode(StackMode::ABOVE))?;
                self.conn.map_window(sprite.window)?;
            } else {
                self.conn.unmap_window(sprite.window)?;
            }
            state.shown = visible;
        }
        Ok(())
    }

    /// Nhận hình RGBA từ canvas và đặt làm nền cửa sổ, nên X tự vẽ lại khi cần.
    pub fn set_picture(&self, id: &str, picture: Picture, rgba: &[u8]) -> Result<()> {
        let sprite = match id {
            "paw" => &self.paw,
            "paw-down" => &self.paw_down,
            "yarn" => &self.yarn,
            _ => return Err(format!("Không có hình tên {id}").into()),
        };
        picture.check(rgba)?;
        let Picture { w, h, .. } = picture;
        let bgra = premultiply(rgba, true);

        let mut state = lock(&sprite.state);
        let resized = state.picture.is_none_or(|old| (old.w, old.h, old.hit) != (w, h, picture.hit));
        if resized {
            if state.picture.is_some() {
                self.conn.free_pixmap(state.pixmap)?;
            }
            state.pixmap = self.conn.generate_id()?;
            self.conn.create_pixmap(32, state.pixmap, sprite.window, w, h)?;
            self.conn.configure_window(
                sprite.window,
                &ConfigureWindowAux::new().width(u32::from(w)).height(u32::from(h)),
            )?;
            self.conn.shape_rectangles(
                shape::SO::SET, shape::SK::INPUT, ClipOrdering::UNSORTED, sprite.window, 0, 0, &disc(picture),
            )?;
        }
        self.conn.put_image(ImageFormat::Z_PIXMAP, state.pixmap, self.gc, w, h, 0, 0, 0, 32, &bgra)?;
        self.conn.change_window_attributes(
            sprite.window,
            &ChangeWindowAttributesAux::new().background_pixmap(state.pixmap),
        )?;
        self.conn.clear_area(false, sprite.window, 0, 0, 0, 0)?;
        state.picture = Some(picture);
        drop(state);
        self.conn.flush()?;
        Ok(())
    }

    pub fn move_yarn(&self, x: i32, y: i32, visible: bool) -> Result<()> {
        self.place(&self.yarn, x, y, visible)?;
        self.conn.flush()?;
        Ok(())
    }

    pub fn set_mode(&self, mode: Mode) -> Result<()> {
        *lock(&self.mode) = mode;
        self.sync_pointer()?;
        self.conn.flush()?;
        Ok(())
    }

    /// Một nhịp vẽ: dời cửa sổ mèo (góc trên trái) và trả về đầu vào mới nhất.
    pub fn frame(&self, x: i32, y: i32) -> Result<InputState> {
        let cat = self.cat.load(Ordering::Relaxed);
        self.conn.configure_window(cat, &ConfigureWindowAux::new().x(x).y(y))?;
        // Menu, tooltip mở sau sẽ nằm đè lên mèo, nên thỉnh thoảng nhấc lại lên trên
        if self.frames.fetch_add(1, Ordering::Relaxed) % 30 == 0 {
            for window in [self.yarn.window, cat, self.paw.window, self.paw_down.window] {
                self.conn.configure_window(window, &ConfigureWindowAux::new().stack_mode(StackMode::ABOVE))?;
            }
        }
        self.conn.flush()?;
        Ok(*lock(&self.input))
    }

    pub fn surroundings(&self) -> Result<Surroundings> {
        self.read_shell()?;
        let monitors = self.conn.randr_get_monitors(self.root, true)?.reply()?.monitors;
        let screens = monitors.iter().map(|m| Rect { x: m.x.into(), y: m.y.into(), w: m.width.into(), h: m.height.into() }).collect();
        Ok(Surroundings { screens, fullscreen: self.fullscreen().unwrap_or(false) })
    }

    fn fullscreen(&self) -> Result<bool> {
        let active = self
            .conn
            .get_property(false, self.root, self.active_window, AtomEnum::WINDOW, 0, 1)?
            .reply()?
            .value32()
            .and_then(|mut v| v.next())
            .unwrap_or(x11rb::NONE);
        if active == x11rb::NONE {
            return Ok(false);
        }
        let state = self.conn.get_property(false, active, self.wm_state, AtomEnum::ATOM, 0, 64)?.reply()?;
        Ok(state.value32().is_some_and(|mut atoms| atoms.any(|a| a == self.wm_fullscreen)))
    }
}

/// Hình tròn nhận chuột, ghép từ các dải ngang.
fn disc(picture: Picture) -> Vec<Rectangle> {
    let r = picture.hit;
    (-r..r)
        .map(|dy| {
            let half = f32::from(r * r - dy * dy).max(0.0).sqrt() as i16;
            Rectangle {
                x: picture.hot_x - half,
                y: picture.hot_y + dy,
                width: (half * 2).max(0) as u16,
                height: 1,
            }
        })
        .filter(|rect| rect.width > 0)
        .collect()
}
