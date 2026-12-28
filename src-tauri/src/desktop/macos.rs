//! macOS. Vị trí chuột, số lần bấm và số lần gõ lấy từ bộ đếm của hệ thống nên không cần xin quyền
//! Trợ năng hay Giám sát đầu vào. Mọi cửa sổ chỉ được đụng tới trên luồng chính.

use std::{
    cell::RefCell,
    ffi::c_void,
    fs::File,
    sync::{
        Arc, Mutex, OnceLock,
        atomic::{AtomicBool, AtomicI32, Ordering},
    },
    thread,
    time::{Duration, Instant},
};

use block2::RcBlock;
use objc2::{AnyThread, MainThreadMarker, MainThreadOnly, rc::{Retained, autoreleasepool}};
use objc2_app_kit::{
    NSBackingStoreType, NSBitmapImageRep, NSColor, NSCursor, NSDeviceRGBColorSpace, NSEvent, NSEventMask, NSImage,
    NSImageView, NSPanel, NSScreenSaverWindowLevel, NSWindow, NSWindowCollectionBehavior, NSWindowStyleMask,
};
use objc2_core_foundation::{CFBoolean, CFDictionary, CFNumber, CFRetained, CFString, CFType, CGPoint, CGRect, CGSize};
use objc2_core_graphics::*;
use objc2_foundation::NSData;
use tauri::{AppHandle, LogicalPosition, Manager, WebviewWindow};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

use super::{ALREADY_RUNNING, CursorKind, InputState, Mode, Picture, Rect, Result, Surroundings, lock, premultiply};

const YARN: usize = 0;
const PAW: usize = 1;
const PAW_DOWN: usize = 2;

/// Lăn bao nhiêu điểm trên trackpad thì tính bằng một nấc con lăn.
const POINTS_PER_NOTCH: f64 = 40.0;
/// Tầng của thanh menu; nó biến mất khi có ứng dụng toàn màn hình.
const MENU_BAR_LAYER: i64 = 24;

#[link(name = "CoreGraphics", kind = "framework")]
unsafe extern "C" {
    // API riêng của Apple, cách duy nhất để một app chạy nền ẩn được con trỏ
    fn CGSMainConnectionID() -> i32;
    fn CGSSetConnectionProperty(from: i32, to: i32, key: *const c_void, value: *const c_void) -> i32;
}

#[derive(Clone, Copy, Default, PartialEq)]
struct Place {
    x: i32,
    y: i32,
    visible: bool,
}

#[derive(Default)]
struct Sprite {
    picture: Option<Picture>,
    /// Hình mới chưa đưa lên cửa sổ.
    pending: Option<Vec<u8>>,
    want: Place,
    shown: Place,
}

pub struct Desktop {
    app: OnceLock<AppHandle>,
    input: Mutex<InputState>,
    mode: Mutex<Mode>,
    sprites: [Mutex<Sprite>; 3],
    scroll: AtomicI32,
    locked: AtomicBool,
    want_hidden: AtomicBool,
    hidden: AtomicBool,
    /// Đã có một lượt cập nhật xếp hàng ở luồng chính.
    queued: AtomicBool,
    _single: File,
}

thread_local! {
    /// Chỉ có trên luồng chính, theo thứ tự YARN, PAW, PAW_DOWN.
    static PANELS: RefCell<Vec<Retained<NSPanel>>> = const { RefCell::new(Vec::new()) };
}

impl Desktop {
    pub fn open() -> Result<Self> {
        // Khoá tệp tự nhả khi app thoát, kể cả khi bị kill
        let single = File::create(std::env::temp_dir().join("miu-cursor.lock"))?;
        if single.try_lock().is_err() {
            return Err(ALREADY_RUNNING.into());
        }
        Ok(Self {
            app: OnceLock::new(),
            input: Mutex::default(),
            mode: Mutex::default(),
            sprites: Default::default(),
            scroll: AtomicI32::new(0),
            locked: AtomicBool::new(false),
            want_hidden: AtomicBool::new(false),
            hidden: AtomicBool::new(false),
            queued: AtomicBool::new(false),
            _single: single,
        })
    }

    pub fn close(&self) {
        if self.hidden.swap(false, Ordering::Relaxed) {
            CGDisplayShowCursor(CGMainDisplayID());
        }
    }

    pub fn adopt_cat(self: &Arc<Self>, window: &WebviewWindow) -> Result<()> {
        let mtm = MainThreadMarker::new().ok_or("Phải gọi trên luồng chính")?;
        window.set_ignore_cursor_events(true)?;
        window.show()?;
        // SAFETY: Tauri trả về NSWindow đang sống, và ta đang ở luồng chính
        let cat: &NSWindow = unsafe { &*window.ns_window()?.cast() };
        float(cat, 0);
        PANELS.with_borrow_mut(|panels| *panels = (YARN..=PAW_DOWN).map(|index| panel(index, mtm)).collect());
        window.app_handle().plugin(tauri_plugin_global_shortcut::Builder::new().build())?;
        drop(self.app.set(window.app_handle().clone()));

        let key = CFString::from_str("SetsCursorInBackground");
        // SAFETY: hai tham số đầu là kết nối của chính app; key và value là đối tượng CF đang sống
        unsafe {
            let me = CGSMainConnectionID();
            CGSSetConnectionProperty(
                me, me, (&raw const *key).cast(), (&raw const *CFBoolean::new(true)).cast(),
            );
        }

        // Bộ đếm hệ thống không cho biết chiều cuộn, nên riêng cuộn phải nghe sự kiện
        let desktop = self.clone();
        let rest = RefCell::new(0.0);
        let on_scroll = RcBlock::new(move |event: std::ptr::NonNull<NSEvent>| {
            // SAFETY: AppKit giữ sự kiện sống trong suốt lời gọi
            let event = unsafe { event.as_ref() };
            let delta = event.scrollingDeltaY();
            let notches = if event.hasPreciseScrollingDeltas() {
                let total = *rest.borrow() + delta / POINTS_PER_NOTCH;
                *rest.borrow_mut() = total.fract();
                total.trunc() as i32
            } else if delta == 0.0 {
                0
            } else {
                delta.signum() as i32
            };
            desktop.scroll.fetch_sub(notches, Ordering::Relaxed);
        });
        // Nghe suốt vòng đời ứng dụng
        std::mem::forget(NSEvent::addGlobalMonitorForEventsMatchingMask_handler(NSEventMask::ScrollWheel, &on_scroll));
        Ok(())
    }

    /// Theo dõi chuột trên luồng riêng tới khi app thoát.
    pub fn listen(self: &Arc<Self>, on_hotkey: impl Fn() + Send + Sync + 'static) -> Result<()> {
        let app = self.app.get().ok_or("Chưa có cửa sổ con vật")?;
        let registered = app.global_shortcut().on_shortcut("ctrl+alt+KeyM", move |_, _, event| {
            if event.state == ShortcutState::Pressed {
                on_hotkey();
            }
        });
        if let Err(error) = registered {
            // Ứng dụng khác giữ phím tắt này rồi thì vẫn còn biểu tượng trên thanh menu
            eprintln!("Không đăng ký được phím tắt: {error}");
        }

        let count = |kind| CGEventSource::counter_for_event_type(CGEventSourceStateID::HIDSystemState, kind);
        let counters = || {
            [CGEventType::LeftMouseDown, CGEventType::OtherMouseDown, CGEventType::RightMouseDown, CGEventType::KeyDown]
                .map(count)
        };
        let start = counters();
        let held = |button, bit: u8| {
            if CGEventSource::button_state(CGEventSourceStateID::HIDSystemState, button) { bit } else { 0 }
        };
        let cursors = autoreleasepool(|_| known_cursors());
        let mut cursor_read = Instant::now() - Duration::from_secs(1);
        let mut moved = Instant::now();
        loop {
            autoreleasepool(|_| {
                let at = CGEvent::location(CGEvent::new(None).as_deref());
                let now = counters();
                let since = |i: usize| now[i].wrapping_sub(start[i]);
                // So hình con trỏ tốn hơn nhiều so với hỏi vị trí
                let kind = (cursor_read.elapsed() > Duration::from_millis(80)).then(|| {
                    cursor_read = Instant::now();
                    kind_of(&cursors)
                });
                let mut input = lock(&self.input);
                let before = (input.x, input.y, input.buttons);
                (input.x, input.y) = (at.x.floor() as i32, at.y.floor() as i32);
                input.buttons =
                    held(CGMouseButton::Left, 1) | held(CGMouseButton::Center, 2) | held(CGMouseButton::Right, 4);
                (input.left, input.middle, input.right, input.keys) = (since(0), since(1), since(2), since(3));
                input.scroll = self.scroll.load(Ordering::Relaxed);
                input.kind = kind.unwrap_or(input.kind);
                if before != (input.x, input.y, input.buttons) {
                    moved = Instant::now();
                }
            });
            self.refresh();
            // Chuột đứng yên thì hỏi thưa lại cho đỡ tốn pin
            thread::sleep(Duration::from_millis(if moved.elapsed().as_secs() < 2 { 8 } else { 33 }));
        }
    }

    /// Tính trạng thái mong muốn; có gì đổi thì nhờ luồng chính làm.
    fn refresh(self: &Arc<Self>) {
        let (input, mode) = (*lock(&self.input), *lock(&self.mode));
        let ready = [PAW, PAW_DOWN].iter().all(|&i| lock(&self.sprites[i]).picture.is_some());
        let replace = mode.active
            && mode.replace
            && ready
            && !self.locked.load(Ordering::Relaxed)
            && input.kind.replaceable();
        self.want_hidden.store(replace, Ordering::Relaxed);
        for (index, pressed) in [(PAW, false), (PAW_DOWN, true)] {
            lock(&self.sprites[index]).want =
                Place { x: input.x, y: input.y, visible: replace && (input.buttons != 0) == pressed };
        }
        let changed = self.hidden.load(Ordering::Relaxed) != replace
            || self.sprites.iter().any(|sprite| {
                let sprite = lock(sprite);
                sprite.pending.is_some() || (sprite.want != sprite.shown && (sprite.want.visible || sprite.shown.visible))
            });
        if changed
            && let Some(app) = self.app.get()
            && !self.queued.swap(true, Ordering::AcqRel)
        {
            let desktop = self.clone();
            if app.run_on_main_thread(move || desktop.apply()).is_err() {
                self.queued.store(false, Ordering::Release);
            }
        }
    }

    /// Chạy trên luồng chính.
    fn apply(&self) {
        self.queued.store(false, Ordering::Release);
        let Some(mtm) = MainThreadMarker::new() else { return };
        PANELS.with_borrow(|panels| {
            for (sprite, panel) in self.sprites.iter().zip(panels) {
                lock(sprite).apply(panel, mtm);
            }
        });
        let hide = self.want_hidden.load(Ordering::Relaxed);
        if self.hidden.swap(hide, Ordering::Relaxed) != hide {
            // macOS tự hiện lại con trỏ khi app thoát, vì lệnh ẩn gắn với kết nối của app
            if hide { CGDisplayHideCursor(CGMainDisplayID()) } else { CGDisplayShowCursor(CGMainDisplayID()) };
        }
    }

    pub fn set_picture(&self, id: &str, picture: Picture, rgba: &[u8]) -> Result<()> {
        let index = match id {
            "yarn" => YARN,
            "paw" => PAW,
            "paw-down" => PAW_DOWN,
            _ => return Err(format!("Không có hình tên {id}").into()),
        };
        picture.check(rgba)?;
        if !(0.5..=8.0).contains(&picture.scale) {
            return Err("Tỉ lệ hình không hợp lệ".into());
        }
        let mut sprite = lock(&self.sprites[index]);
        sprite.picture = Some(picture);
        sprite.pending = Some(premultiply(rgba, false));
        Ok(())
    }

    pub fn move_yarn(&self, x: i32, y: i32, visible: bool) -> Result<()> {
        lock(&self.sprites[YARN]).want = Place { x, y, visible };
        Ok(())
    }

    pub fn set_mode(&self, mode: Mode) -> Result<()> {
        *lock(&self.mode) = mode;
        Ok(())
    }

    /// Một nhịp vẽ: dời cửa sổ con vật (góc trên trái) và trả về đầu vào mới nhất.
    pub fn frame(&self, x: i32, y: i32) -> Result<InputState> {
        if let Some(cat) = self.app.get().and_then(|app| app.get_webview_window("cat")) {
            cat.set_position(LogicalPosition::new(x, y))?;
        }
        Ok(*lock(&self.input))
    }

    pub fn surroundings(&self) -> Result<Surroundings> {
        self.locked.store(screen_locked(), Ordering::Relaxed);
        let mut ids = [0; 16];
        let mut count = 0;
        // SAFETY: mảng có đúng số phần tử đã khai báo
        unsafe { CGGetActiveDisplayList(ids.len() as u32, ids.as_mut_ptr(), &mut count) };
        let displays: Vec<CGRect> = ids[..count as usize].iter().map(|&id| CGDisplayBounds(id)).collect();
        let screens = displays
            .iter()
            .map(|d| Rect {
                x: d.origin.x as i32, y: d.origin.y as i32, w: d.size.width as i32, h: d.size.height as i32,
            })
            .collect();
        Ok(Surroundings { screens, fullscreen: autoreleasepool(|_| fullscreen(&displays)) })
    }
}

impl Sprite {
    fn apply(&mut self, panel: &NSPanel, mtm: MainThreadMarker) {
        let Some(picture) = self.picture else { return };
        let size = CGSize::new(f64::from(picture.w) / picture.scale, f64::from(picture.h) / picture.scale);
        if let Some(rgba) = self.pending.take() {
            let Some(image) = image(picture, size, &rgba) else { return eprintln!("Không tạo được hình") };
            panel.setContentView(Some(&NSImageView::imageViewWithImage(&image, mtm)));
            panel.setContentSize(size);
            // Hình mới có thể có điểm neo khác nên phải đặt lại vị trí
            self.shown.visible = false;
        }
        if self.want == self.shown {
            return;
        }
        let Place { x, y, visible } = self.want;
        if visible {
            // Cocoa đo từ góc dưới trái của màn hình chính, còn toạ độ chuột đo từ góc trên trái
            let screen = CGDisplayBounds(CGMainDisplayID()).size.height;
            let left = f64::from(x) - f64::from(picture.hot_x) / picture.scale;
            let top = f64::from(y) - f64::from(picture.hot_y) / picture.scale;
            panel.setFrameOrigin(CGPoint::new(left, screen - top - size.height));
            if !self.shown.visible {
                panel.orderFrontRegardless();
            }
        } else {
            panel.orderOut(None);
        }
        self.shown = self.want;
    }
}

/// Nổi trên mọi cửa sổ, có mặt ở mọi Space, kể cả bên cạnh ứng dụng toàn màn hình.
fn float(window: &NSWindow, above: isize) {
    window.setLevel(NSScreenSaverWindowLevel + above);
    window.setCollectionBehavior(
        NSWindowCollectionBehavior::CanJoinAllSpaces
            | NSWindowCollectionBehavior::Stationary
            | NSWindowCollectionBehavior::FullScreenAuxiliary
            | NSWindowCollectionBehavior::IgnoresCycle,
    );
}

fn panel(index: usize, mtm: MainThreadMarker) -> Retained<NSPanel> {
    let panel = NSPanel::initWithContentRect_styleMask_backing_defer(
        NSPanel::alloc(mtm),
        CGRect::new(CGPoint::new(0.0, 0.0), CGSize::new(1.0, 1.0)),
        NSWindowStyleMask::Borderless | NSWindowStyleMask::NonactivatingPanel,
        NSBackingStoreType::Buffered,
        false,
    );
    panel.setOpaque(false);
    panel.setBackgroundColor(Some(&NSColor::clearColor()));
    panel.setHasShadow(false);
    panel.setHidesOnDeactivate(false);
    if index != YARN {
        // Cuộn len cầm được; dấu chân thì phải để chuột xuyên qua
        panel.setIgnoresMouseEvents(true);
    }
    // Từ dưới lên: cuộn len, con vật, dấu chân
    float(&panel, if index == YARN { -1 } else { 1 });
    panel
}

fn image(picture: Picture, size: CGSize, rgba: &[u8]) -> Option<Retained<NSImage>> {
    let (w, h) = (picture.w as isize, picture.h as isize);
    // SAFETY: để AppKit tự cấp bộ nhớ đúng h hàng × 4w byte, rồi chép vào đúng chừng đó
    let bitmap = unsafe {
        let bitmap = NSBitmapImageRep::initWithBitmapDataPlanes_pixelsWide_pixelsHigh_bitsPerSample_samplesPerPixel_hasAlpha_isPlanar_colorSpaceName_bytesPerRow_bitsPerPixel(
            NSBitmapImageRep::alloc(), std::ptr::null_mut(), w, h, 8, 4, true, false, NSDeviceRGBColorSpace, w * 4, 32,
        )?;
        std::ptr::copy_nonoverlapping(rgba.as_ptr(), bitmap.bitmapData(), rgba.len());
        bitmap
    };
    let image = NSImage::initWithSize(NSImage::alloc(), size);
    image.addRepresentation(&bitmap);
    Some(image)
}

type KnownCursor = (Retained<NSData>, CursorKind);

fn known_cursors() -> Vec<KnownCursor> {
    [
        (NSCursor::arrowCursor(), CursorKind::Default),
        (NSCursor::contextualMenuCursor(), CursorKind::Default),
        (NSCursor::pointingHandCursor(), CursorKind::Link),
        (NSCursor::IBeamCursor(), CursorKind::Text),
        (NSCursor::openHandCursor(), CursorKind::Drag),
        (NSCursor::closedHandCursor(), CursorKind::Drag),
        (NSCursor::dragCopyCursor(), CursorKind::Drag),
        (NSCursor::operationNotAllowedCursor(), CursorKind::No),
    ]
    .into_iter()
    .filter_map(|(cursor, kind)| Some((cursor.image().TIFFRepresentation()?, kind)))
    .collect()
}

/// Hệ thống không nói con trỏ đang là loại nào, chỉ cho xem hình. Không nhận ra thì giữ con trỏ thật.
#[allow(deprecated)]
fn kind_of(known: &[KnownCursor]) -> CursorKind {
    NSCursor::currentSystemCursor()
        .and_then(|cursor| cursor.image().TIFFRepresentation())
        .and_then(|now| known.iter().find(|(data, _)| data.isEqualToData(&now)))
        .map_or(CursorKind::Precise, |(_, kind)| *kind)
}

type Info = CFDictionary<CFString, CFType>;

fn screen_locked() -> bool {
    let Some(session) = CGSessionCopyCurrentDictionary() else { return true };
    // SAFETY: tài liệu của Apple: khoá là chuỗi, giá trị là đối tượng CF
    let session: CFRetained<Info> = unsafe { CFRetained::cast_unchecked(session) };
    let locked = session.get(&CFString::from_str("CGSSessionScreenIsLocked"));
    locked.is_some_and(|value| value.downcast_ref::<CFBoolean>().is_some_and(CFBoolean::as_bool))
}

/// Có màn hình nào mà một cửa sổ thường phủ kín bề ngang tới đáy, trong khi thanh menu đã biến mất.
/// Không đòi phủ tới đỉnh, vì trên máy có tai thỏ phần đó để trống.
fn fullscreen(displays: &[CGRect]) -> bool {
    let options = CGWindowListOption::OptionOnScreenOnly | CGWindowListOption::ExcludeDesktopElements;
    let Some(list) = CGWindowListCopyWindowInfo(options, 0) else { return false };
    // SAFETY: tài liệu của Apple: danh sách các từ điển có khoá là chuỗi
    let list: CFRetained<objc2_core_foundation::CFArray<Info>> = unsafe { CFRetained::cast_unchecked(list) };
    let windows: Vec<(i64, CGRect)> = list
        .iter()
        .filter_map(|info| {
            // SAFETY: các hằng này do CoreGraphics cung cấp
            let (layer, bounds) = unsafe { (kCGWindowLayer, kCGWindowBounds) };
            let layer = info.get(layer)?.downcast_ref::<CFNumber>()?.as_i64()?;
            let bounds = info.get(bounds)?;
            let mut area = CGRect::default();
            // SAFETY: `area` sống suốt lời gọi
            let read = unsafe {
                CGRectMakeWithDictionaryRepresentation(bounds.downcast_ref::<CFDictionary>(), &mut area)
            };
            read.then_some((layer, area))
        })
        .collect();
    displays.iter().any(|screen| {
        let on = |wanted: i64, window: &(i64, CGRect)| {
            let (layer, area) = window;
            *layer == wanted && area.origin.x == screen.origin.x && area.size.width == screen.size.width
        };
        let bottom = |area: &CGRect| area.origin.y + area.size.height;
        let filled = windows.iter().any(|w| {
            on(0, w) && bottom(&w.1) >= bottom(screen) && w.1.size.height > screen.size.height * 0.9
        });
        let menu_bar = windows.iter().any(|w| on(MENU_BAR_LAYER, w) && w.1.origin.y == screen.origin.y);
        filled && !menu_bar
    })
}
