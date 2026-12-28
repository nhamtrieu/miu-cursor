//! Phần native: nghe chuột toàn cục, thay con trỏ gốc, và các cửa sổ hình ảnh tí hon.
//! Mỗi hệ điều hành có một `Desktop` riêng nhưng cùng một bộ hàm.

use std::sync::{Mutex, MutexGuard, PoisonError};

use serde::{Deserialize, Serialize};

#[cfg(target_os = "linux")]
mod x11;
#[cfg(target_os = "linux")]
mod x11_cursor;
#[cfg(target_os = "linux")]
pub use x11::Desktop;

#[cfg(windows)]
mod windows;
#[cfg(windows)]
pub use windows::Desktop;

#[cfg(target_os = "macos")]
mod macos;
#[cfg(target_os = "macos")]
pub use macos::Desktop;

pub type Result<T, E = Box<dyn std::error::Error + Send + Sync>> = std::result::Result<T, E>;

const ALREADY_RUNNING: &str = "Miu Cursor đang chạy rồi (xem biểu tượng trên khay hệ thống).\n\
     Miu Cursor is already running (look for its tray icon).";

/// Con trỏ gốc đang có ý nghĩa gì. Khớp với `CursorKind` trong src/engine/input.ts.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum CursorKind {
    #[default]
    Default,
    Link,
    Text,
    /// macOS tự vẽ vòng quay chờ, ứng dụng không thấy được.
    #[cfg_attr(target_os = "macos", allow(dead_code))]
    Busy,
    Drag,
    No,
    Precise,
}

impl CursorKind {
    /// Các hình mang thông tin cần thiết khi thao tác thì giữ con trỏ thật, không thay bằng dấu chân.
    pub fn replaceable(self) -> bool {
        !matches!(self, Self::Text | Self::Precise)
    }
}

/// Khớp với `InputState` trong src/engine/input.ts. Các bộ đếm chỉ tăng (riêng `scroll` có dấu).
#[derive(Clone, Copy, Debug, Default, Serialize)]
pub struct InputState {
    x: i32,
    y: i32,
    buttons: u8,
    left: u32,
    middle: u32,
    right: u32,
    scroll: i32,
    /// Chỉ là số lần gõ. Mã phím không được đọc hay lưu ở bất kỳ đâu.
    keys: u32,
    kind: CursorKind,
}

#[derive(Serialize)]
pub struct Rect {
    x: i32,
    y: i32,
    w: i32,
    h: i32,
}

#[derive(Serialize)]
pub struct Surroundings {
    screens: Vec<Rect>,
    fullscreen: bool,
}

#[derive(Clone, Copy, Default, Deserialize)]
pub struct Mode {
    /// Con vật đang hiện (không tạm dừng).
    active: bool,
    /// Thay con trỏ gốc bằng dấu chân.
    replace: bool,
}

/// Mọi kích thước tính bằng pixel của hình.
#[derive(Clone, Copy, Deserialize)]
pub struct Picture {
    w: u16,
    h: u16,
    /// Điểm neo trong hình: điểm click của dấu chân, tâm của cuộn len.
    #[serde(rename = "hotX")]
    hot_x: i16,
    #[serde(rename = "hotY")]
    hot_y: i16,
    /// Bán kính vùng nhận chuột quanh điểm neo; 0 = chuột xuyên qua hoàn toàn.
    /// Windows và macOS tự cho chuột xuyên qua chỗ trong suốt nên không cần tới.
    #[cfg_attr(not(target_os = "linux"), allow(dead_code))]
    hit: i16,
    /// Số pixel trên một đơn vị toạ độ; chỉ khác 1 trên màn hình Retina.
    #[cfg_attr(not(target_os = "macos"), allow(dead_code))]
    scale: f64,
}

impl Picture {
    fn check(self, rgba: &[u8]) -> Result<()> {
        let Self { w, h, .. } = self;
        if w == 0 || h == 0 || w > 1024 || h > 1024 || rgba.len() != usize::from(w) * usize::from(h) * 4 {
            return Err("Kích thước hình không hợp lệ".into());
        }
        Ok(())
    }
}

/// Nhân sẵn alpha, và đổi sang thứ tự BGRA nếu hệ điều hành cần.
fn premultiply(rgba: &[u8], bgra: bool) -> Vec<u8> {
    let mul = |c: u8, a: u8| ((u16::from(c) * u16::from(a) + 127) / 255) as u8;
    rgba.chunks_exact(4)
        .flat_map(|p| {
            let (r, g, b) = (mul(p[0], p[3]), mul(p[1], p[3]), mul(p[2], p[3]));
            if bgra { [b, g, r, p[3]] } else { [r, g, b, p[3]] }
        })
        .collect()
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

#[cfg(test)]
mod tests {
    use super::premultiply;

    #[test]
    fn premultiplies_and_swaps() {
        assert_eq!(premultiply(&[255, 100, 0, 255], true), [0, 100, 255, 255]);
        assert_eq!(premultiply(&[255, 100, 0, 0], false), [0, 0, 0, 0]);
    }
}
