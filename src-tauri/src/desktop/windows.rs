//! Windows. Mọi cửa sổ hình ảnh sống trên một luồng riêng; các luồng khác chỉ ghi điều mình muốn vào
//! `Desktop` rồi gửi `WAKE`, nên không bao giờ phải khoá chéo giữa các luồng.

use std::{
    os::windows::process::CommandExt,
    process::Command,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, AtomicIsize, AtomicU32, Ordering},
    },
};

use tauri::WebviewWindow;
use windows::{
    Win32::{
        Foundation::{COLORREF, ERROR_ALREADY_EXISTS, GetLastError, HANDLE, HWND, LPARAM, LRESULT, POINT, RECT, SIZE, WPARAM},
        Graphics::Gdi::*,
        System::{
            LibraryLoader::{GetModuleHandleW, GetProcAddress},
            Threading::{CREATE_NO_WINDOW, CreateMutexW, INFINITE, OpenProcess, PROCESS_SYNCHRONIZE, WaitForSingleObject},
        },
        UI::{
            Input::{KeyboardAndMouse::*, *},
            WindowsAndMessaging::*,
        },
    },
    core::{BOOL, PCWSTR, s, w},
};

use super::{ALREADY_RUNNING, CursorKind, InputState, Mode, Picture, Rect, Result, Surroundings, lock, premultiply};

/// Có việc mới cho luồng cửa sổ: hình mới, chế độ mới, hoặc vừa sang khung hình khác.
const WAKE: u32 = WM_APP;
const GUARD_FLAG: &str = "--restore-cursor-after";

/// Các hình trỏ dùng chung của hệ thống. Loại nào `replaceable` thì bị thay bằng hình rỗng khi dùng dấu chân.
const CURSORS: [(PCWSTR, SYSTEM_CURSOR_ID, CursorKind); 7] = [
    (IDC_ARROW, OCR_NORMAL, CursorKind::Default),
    (IDC_HAND, OCR_HAND, CursorKind::Link),
    (IDC_IBEAM, OCR_IBEAM, CursorKind::Text),
    (IDC_WAIT, OCR_WAIT, CursorKind::Busy),
    (IDC_APPSTARTING, OCR_APPSTARTING, CursorKind::Busy),
    (IDC_SIZEALL, OCR_SIZEALL, CursorKind::Drag),
    (IDC_NO, OCR_NO, CursorKind::No),
];

const YARN: usize = 0;
const PAW: usize = 1;
const PAW_DOWN: usize = 2;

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
    window: isize,
    want: Place,
    shown: Place,
}

#[derive(Default)]
pub struct Desktop {
    input: Mutex<InputState>,
    mode: Mutex<Mode>,
    sprites: [Mutex<Sprite>; 3],
    cat: AtomicIsize,
    /// Cửa sổ ẩn nhận chuột thô, phím tắt và `WAKE`.
    sink: AtomicIsize,
    frames: AtomicU32,
    blanked: AtomicBool,
}

fn hwnd(window: isize) -> HWND {
    HWND(window as *mut _)
}

/// Trả lại toàn bộ con trỏ theo bộ người dùng đang chọn.
fn restore_cursors() {
    // Hỏng thì cũng không còn cách nào khác để trả con trỏ
    drop(unsafe { SystemParametersInfoW(SPI_SETCURSORS, 0, None, SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS(0)) });
}

fn blank_cursors() -> Result<()> {
    let (w, h) = unsafe { (GetSystemMetrics(SM_CXCURSOR), GetSystemMetrics(SM_CYCURSOR)) };
    let bytes = (w as usize).div_ceil(16) * 2 * h as usize;
    let (and, xor) = (vec![0xffu8; bytes], vec![0u8; bytes]);
    for (_, id, kind) in CURSORS {
        if kind.replaceable() {
            // SetSystemCursor nuốt luôn con trỏ được đưa, nên mỗi lần một bản mới
            unsafe {
                let blank = CreateCursor(None, 0, 0, w, h, and.as_ptr().cast(), xor.as_ptr().cast())?;
                SetSystemCursor(blank, id)?;
            }
        }
    }
    Ok(())
}

/// Start, Task View, thông báo… nằm ở tầng cao hơn mọi cửa sổ "luôn ở trên", sẽ che mất dấu chân.
fn covered_by_shell(at: POINT) -> bool {
    type GetWindowBand = unsafe extern "system" fn(HWND, *mut u32) -> BOOL;
    const DESKTOP_BAND: u32 = 1;
    unsafe {
        let Ok(user32) = GetModuleHandleW(w!("user32.dll")) else { return false };
        let Some(address) = GetProcAddress(user32, s!("GetWindowBand")) else { return false };
        let get_band: GetWindowBand = std::mem::transmute(address);
        let window = GetAncestor(WindowFromPoint(at), GA_ROOT);
        let mut band = DESKTOP_BAND;
        !window.is_invalid() && get_band(window, &mut band).as_bool() && band > DESKTOP_BAND
    }
}

unsafe extern "system" fn window_proc(window: HWND, message: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    unsafe { DefWindowProcW(window, message, wparam, lparam) }
}

impl Desktop {
    /// Con trỏ rỗng là thay đổi toàn hệ thống và vẫn còn đó nếu app bị kill, nên có một bản sao của
    /// chính app ngồi chờ app chết để dọn. Trả về `true` nếu tiến trình này là bản sao ấy.
    pub fn run_as_guard() -> bool {
        let mut args = std::env::args().skip_while(|arg| arg != GUARD_FLAG).skip(1);
        let Some(pid) = args.next().and_then(|pid| pid.parse().ok()) else { return false };
        unsafe {
            if let Ok(process) = OpenProcess(PROCESS_SYNCHRONIZE, false, pid) {
                WaitForSingleObject(process, INFINITE);
            }
        }
        restore_cursors();
        true
    }

    pub fn open() -> Result<Self> {
        unsafe {
            // Không đóng handle: mutex sống cùng tiến trình
            let _mutex: HANDLE = CreateMutexW(None, false, w!("Local\\MiuCursorRunning"))?;
            if GetLastError() == ERROR_ALREADY_EXISTS {
                return Err(ALREADY_RUNNING.into());
            }
        }
        restore_cursors();
        Command::new(std::env::current_exe()?)
            .args([GUARD_FLAG, &std::process::id().to_string()])
            .creation_flags(CREATE_NO_WINDOW.0)
            .spawn()?;
        Ok(Self::default())
    }

    pub fn close(&self) {
        restore_cursors();
    }

    pub fn adopt_cat(self: &Arc<Self>, window: &WebviewWindow) -> Result<()> {
        window.set_ignore_cursor_events(true)?;
        window.set_always_on_top(true)?;
        window.show()?;
        self.cat.store(window.hwnd()?.0 as isize, Ordering::Relaxed);
        Ok(())
    }

    /// Luồng cửa sổ: tạo các cửa sổ hình ảnh rồi nghe chuột tới khi app thoát.
    pub fn listen(&self, on_hotkey: impl Fn()) -> Result<()> {
        const CLASS: PCWSTR = w!("miu-sprite");
        unsafe {
            let instance = GetModuleHandleW(None)?;
            let class = WNDCLASSW {
                lpfnWndProc: Some(window_proc),
                hInstance: instance.into(),
                lpszClassName: CLASS,
                hCursor: LoadCursorW(None, IDC_ARROW)?,
                ..Default::default()
            };
            if RegisterClassW(&class) == 0 {
                return Err(windows::core::Error::from_thread().into());
            }
            let create = |style: WINDOW_EX_STYLE, parent: Option<HWND>| {
                CreateWindowExW(style, CLASS, w!("miu"), WS_POPUP, 0, 0, 1, 1, parent, None, Some(instance.into()), None)
            };
            let floating = WS_EX_LAYERED | WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE;
            for (index, sprite) in self.sprites.iter().enumerate() {
                // Cuộn len cầm được; dấu chân thì phải để chuột xuyên qua
                let style = if index == YARN { floating } else { floating | WS_EX_TRANSPARENT };
                lock(sprite).window = create(style, None)?.0 as isize;
            }

            let sink = create(WINDOW_EX_STYLE(0), Some(HWND_MESSAGE))?;
            const MOUSE: u16 = 2;
            const KEYBOARD: u16 = 6;
            let device = |usage| RAWINPUTDEVICE {
                usUsagePage: 1, usUsage: usage, dwFlags: RIDEV_INPUTSINK, hwndTarget: sink,
            };
            RegisterRawInputDevices(&[device(MOUSE), device(KEYBOARD)], size_of::<RAWINPUTDEVICE>() as u32)?;
            // Ứng dụng khác giữ phím tắt này rồi thì vẫn còn biểu tượng trên khay
            drop(RegisterHotKey(Some(sink), 1, MOD_CONTROL | MOD_ALT | MOD_NOREPEAT, u32::from(b'M')));
            // Dự phòng khi con vật đang ngủ, không có khung hình nào gửi WAKE
            SetTimer(Some(sink), 1, 100, None);
            self.sink.store(sink.0 as isize, Ordering::Release);
            self.refresh();

            let mut message = MSG::default();
            loop {
                match GetMessageW(&mut message, None, 0, 0).0 {
                    0 => return Ok(()),
                    -1 => return Err(windows::core::Error::from_thread().into()),
                    _ => {}
                }
                match message.message {
                    WM_INPUT => {
                        self.count(HRAWINPUT(message.lParam.0 as *mut _));
                        self.refresh();
                    }
                    WAKE | WM_TIMER => self.refresh(),
                    WM_HOTKEY => on_hotkey(),
                    _ => {}
                }
                DispatchMessageW(&message);
            }
        }
    }

    fn count(&self, handle: HRAWINPUT) {
        let mut raw = RAWINPUT::default();
        let mut size = size_of::<RAWINPUT>() as u32;
        let read = unsafe {
            GetRawInputData(
                handle, RID_INPUT, Some((&raw mut raw).cast()), &mut size, size_of::<RAWINPUTHEADER>() as u32,
            )
        };
        if read == u32::MAX {
            return;
        }
        let mut input = lock(&self.input);
        if raw.header.dwType == RIM_TYPEKEYBOARD.0 {
            // Chỉ xem đây là nhấn hay nhả, không đọc mã phím
            let released = u32::from(unsafe { raw.data.keyboard.Flags }) & RI_KEY_BREAK != 0;
            input.keys += u32::from(!released);
        } else if raw.header.dwType == RIM_TYPEMOUSE.0 {
            let buttons = unsafe { raw.data.mouse.Anonymous.Anonymous };
            let flags = u32::from(buttons.usButtonFlags);
            let pressed = |flag: u32| u32::from(flags & flag != 0);
            let (mut left, mut right) = (pressed(RI_MOUSE_LEFT_BUTTON_DOWN), pressed(RI_MOUSE_RIGHT_BUTTON_DOWN));
            if swapped_buttons() {
                std::mem::swap(&mut left, &mut right);
            }
            input.left += left;
            input.right += right;
            input.middle += pressed(RI_MOUSE_MIDDLE_BUTTON_DOWN);
            if flags & RI_MOUSE_WHEEL != 0 {
                // Dương = lăn lên. Touchpad gửi nhiều mẩu nhỏ hơn một nấc, mỗi mẩu cũng tính là đang cuộn
                input.scroll -= i32::from(buttons.usButtonData as i16).signum();
            }
        }
    }

    /// Đọc lại con trỏ, rồi đưa dấu chân và cuộn len về đúng trạng thái mong muốn.
    fn refresh(&self) {
        let mut cursor = CURSORINFO { cbSize: size_of::<CURSORINFO>() as u32, ..Default::default() };
        // Bị từ chối nghĩa là đang ở màn hình khoá hoặc hộp thoại UAC
        let reachable = unsafe { GetCursorInfo(&mut cursor) }.is_ok();
        let at = cursor.ptScreenPos;
        let input = {
            let mut input = lock(&self.input);
            if reachable {
                (input.x, input.y) = (at.x, at.y);
                input.buttons = held_buttons();
                input.kind = kind_of(&cursor);
            }
            *input
        };

        let mode = *lock(&self.mode);
        let ready = [PAW, PAW_DOWN].iter().all(|&i| lock(&self.sprites[i]).picture.is_some());
        let replace = mode.active && mode.replace && ready && reachable && !covered_by_shell(at);
        let visible = replace && input.kind.replaceable();
        for (index, pressed) in [(PAW, false), (PAW_DOWN, true)] {
            lock(&self.sprites[index]).want =
                Place { x: at.x, y: at.y, visible: visible && (input.buttons != 0) == pressed };
        }
        for sprite in &self.sprites {
            if let Err(error) = lock(sprite).apply() {
                eprintln!("Không vẽ được hình: {error}");
            }
        }

        if self.blanked.swap(replace, Ordering::Relaxed) != replace {
            if replace && let Err(error) = blank_cursors() {
                eprintln!("Không ẩn được con trỏ gốc: {error}");
                restore_cursors();
            } else if !replace {
                restore_cursors();
            }
        }
    }

    fn wake(&self) -> Result<()> {
        let sink = self.sink.load(Ordering::Acquire);
        if sink != 0 {
            unsafe { PostMessageW(Some(hwnd(sink)), WAKE, WPARAM(0), LPARAM(0))? };
        }
        Ok(())
    }

    pub fn set_picture(&self, id: &str, picture: Picture, rgba: &[u8]) -> Result<()> {
        let index = match id {
            "yarn" => YARN,
            "paw" => PAW,
            "paw-down" => PAW_DOWN,
            _ => return Err(format!("Không có hình tên {id}").into()),
        };
        picture.check(rgba)?;
        {
            let mut sprite = lock(&self.sprites[index]);
            sprite.picture = Some(picture);
            sprite.pending = Some(premultiply(rgba, true));
        }
        self.wake()
    }

    pub fn move_yarn(&self, x: i32, y: i32, visible: bool) -> Result<()> {
        lock(&self.sprites[YARN]).want = Place { x, y, visible };
        self.wake()
    }

    pub fn set_mode(&self, mode: Mode) -> Result<()> {
        *lock(&self.mode) = mode;
        self.wake()
    }

    /// Một nhịp vẽ: dời cửa sổ con vật (góc trên trái) và trả về đầu vào mới nhất.
    pub fn frame(&self, x: i32, y: i32) -> Result<InputState> {
        // ASYNC: cửa sổ thuộc luồng khác, không đứng chờ nó
        let flags = SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOOWNERZORDER | SWP_ASYNCWINDOWPOS;
        let cat = hwnd(self.cat.load(Ordering::Relaxed));
        unsafe { SetWindowPos(cat, None, x, y, 0, 0, flags | SWP_NOZORDER)? };
        // Menu, tooltip mở sau sẽ nằm đè lên con vật, nên thỉnh thoảng nhấc lại lên trên
        if self.frames.fetch_add(1, Ordering::Relaxed) % 30 == 0 {
            let sprites = self.sprites.each_ref().map(|sprite| hwnd(lock(sprite).window));
            for window in [sprites[YARN], cat, sprites[PAW], sprites[PAW_DOWN]] {
                if !window.is_invalid() {
                    unsafe { SetWindowPos(window, Some(HWND_TOPMOST), 0, 0, 0, 0, flags | SWP_NOMOVE)? };
                }
            }
        }
        self.wake()?;
        Ok(*lock(&self.input))
    }

    pub fn surroundings(&self) -> Result<Surroundings> {
        unsafe extern "system" fn collect(_: HMONITOR, _: HDC, area: *mut RECT, out: LPARAM) -> BOOL {
            let (area, screens) = unsafe { (*area, &mut *(out.0 as *mut Vec<Rect>)) };
            screens.push(Rect {
                x: area.left, y: area.top, w: area.right - area.left, h: area.bottom - area.top,
            });
            true.into()
        }
        let mut screens: Vec<Rect> = Vec::new();
        unsafe { EnumDisplayMonitors(None, None, Some(collect), LPARAM(&raw mut screens as isize)).ok()? };
        Ok(Surroundings { screens, fullscreen: fullscreen() })
    }
}

impl Sprite {
    fn apply(&mut self) -> Result<()> {
        let Some(picture) = self.picture else { return Ok(()) };
        if let Some(bgra) = self.pending.take() {
            paint(hwnd(self.window), picture, &bgra)?;
            // Hình mới có thể có điểm neo khác nên phải đặt lại vị trí
            self.shown.visible = false;
        }
        if self.want == self.shown || (!self.want.visible && !self.shown.visible) {
            return Ok(());
        }
        let Place { x, y, visible } = self.want;
        let show = if visible { SWP_SHOWWINDOW } else { SWP_HIDEWINDOW };
        unsafe {
            SetWindowPos(
                hwnd(self.window), Some(HWND_TOPMOST), x - i32::from(picture.hot_x), y - i32::from(picture.hot_y), 0, 0,
                SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOOWNERZORDER | show,
            )?;
        }
        self.shown = self.want;
        Ok(())
    }
}

/// Đưa hình trong suốt lên cửa sổ; Windows giữ lại nên không phải vẽ lại.
fn paint(window: HWND, picture: Picture, bgra: &[u8]) -> Result<()> {
    let (w, h) = (i32::from(picture.w), i32::from(picture.h));
    let info = BITMAPINFO {
        bmiHeader: BITMAPINFOHEADER {
            biSize: size_of::<BITMAPINFOHEADER>() as u32,
            biWidth: w,
            // Âm = hàng đầu tiên là hàng trên cùng
            biHeight: -h,
            biPlanes: 1,
            biBitCount: 32,
            ..Default::default()
        },
        ..Default::default()
    };
    unsafe {
        let dc = CreateCompatibleDC(None);
        let mut bits = std::ptr::null_mut();
        let bitmap = match CreateDIBSection(Some(dc), &info, DIB_RGB_COLORS, &mut bits, None, 0) {
            Ok(bitmap) => bitmap,
            Err(error) => {
                let _ = DeleteDC(dc);
                return Err(error.into());
            }
        };
        std::ptr::copy_nonoverlapping(bgra.as_ptr(), bits.cast(), bgra.len());
        let old = SelectObject(dc, bitmap.into());
        let blend = BLENDFUNCTION {
            BlendOp: AC_SRC_OVER as u8, SourceConstantAlpha: 255, AlphaFormat: AC_SRC_ALPHA as u8, ..Default::default()
        };
        let done = UpdateLayeredWindow(
            window, None, None, Some(&SIZE { cx: w, cy: h }), Some(dc), Some(&POINT::default()), COLORREF(0),
            Some(&blend), ULW_ALPHA,
        );
        SelectObject(dc, old);
        let _ = DeleteObject(bitmap.into());
        let _ = DeleteDC(dc);
        Ok(done?)
    }
}

fn swapped_buttons() -> bool {
    unsafe { GetSystemMetrics(SM_SWAPBUTTON) != 0 }
}

fn held_buttons() -> u8 {
    let held = |key: VIRTUAL_KEY, bit: u8| if unsafe { GetAsyncKeyState(key.0.into()) } < 0 { bit } else { 0 };
    let (left, right) = if swapped_buttons() { (VK_RBUTTON, VK_LBUTTON) } else { (VK_LBUTTON, VK_RBUTTON) };
    held(left, 1) | held(VK_MBUTTON, 2) | held(right, 4)
}

fn kind_of(cursor: &CURSORINFO) -> CursorKind {
    // Trò chơi hay trình phát phim tự giấu con trỏ thì ta cũng không hiện dấu chân
    if cursor.flags != CURSOR_SHOWING {
        return CursorKind::Precise;
    }
    // Thay hình bằng SetSystemCursor không làm đổi handle, nên vẫn so được khi con trỏ đang rỗng
    CURSORS
        .iter()
        .find(|(name, ..)| unsafe { LoadCursorW(None, *name) }.is_ok_and(|handle| handle == cursor.hCursor))
        .map_or(CursorKind::Precise, |(.., kind)| *kind)
}

fn fullscreen() -> bool {
    /// Màn hình nền và các lớp phủ của Explorer cũng rộng bằng màn hình.
    const SHELL: [&str; 5] =
        ["Progman", "WorkerW", "Windows.UI.Core.CoreWindow", "XamlExplorerHostIslandWindow", "MultitaskingViewFrame"];
    unsafe {
        let window = GetForegroundWindow();
        if window.is_invalid() {
            return false;
        }
        let mut name = [0u16; 64];
        let length = GetClassNameW(window, &mut name) as usize;
        if SHELL.contains(&String::from_utf16_lossy(&name[..length]).as_str()) {
            return false;
        }
        let mut area = RECT::default();
        let mut monitor = MONITORINFO { cbSize: size_of::<MONITORINFO>() as u32, ..Default::default() };
        let known = GetWindowRect(window, &mut area).is_ok()
            && GetMonitorInfoW(MonitorFromWindow(window, MONITOR_DEFAULTTONEAREST), &mut monitor).as_bool();
        let screen = monitor.rcMonitor;
        let covers = area.left <= screen.left && area.top <= screen.top
            && area.right >= screen.right && area.bottom >= screen.bottom;
        // Cửa sổ phóng to bình thường vẫn còn thanh tiêu đề
        let captioned = GetWindowLongW(window, GWL_STYLE) as u32 & WS_CAPTION.0 == WS_CAPTION.0;
        known && covers && !captioned
    }
}
