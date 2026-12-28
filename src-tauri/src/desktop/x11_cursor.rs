//! Đoán con trỏ gốc đang có ý nghĩa gì (nút bấm, ô chữ, đang tải…), từ tên hoặc từ hình của nó.

use std::{
    collections::HashMap,
    hash::{DefaultHasher, Hash, Hasher},
};

use super::CursorKind;

const NAMES: &[(CursorKind, &[&str])] = &[
    (CursorKind::Default, &["default", "left_ptr", "arrow", "top_left_arrow", "context-menu"]),
    (CursorKind::Link, &["pointer", "hand", "hand1", "hand2", "pointing_hand"]),
    (CursorKind::Text, &["text", "xterm", "ibeam", "vertical-text"]),
    (CursorKind::Busy, &["wait", "watch", "progress", "left_ptr_watch", "half-busy"]),
    (
        CursorKind::Drag,
        &["grab", "grabbing", "openhand", "closedhand", "fleur", "move", "copy", "alias", "dnd-move",
          "dnd-copy", "dnd-link", "dnd-ask", "dnd-none"],
    ),
    (CursorKind::No, &["not-allowed", "no-drop", "crossed_circle", "forbidden", "dnd-no-drop"]),
];

pub struct Classifier {
    images: HashMap<u64, CursorKind>,
}

impl Classifier {
    /// Nhiều ứng dụng (Chrome chẳng hạn) không đặt tên cho con trỏ, nên lập sẵn bảng tra theo
    /// hình ảnh từ chính bộ con trỏ của hệ thống.
    pub fn new(theme: &str) -> Self {
        let theme = xcursor::CursorTheme::load(theme);
        let mut images = HashMap::new();
        for (kind, names) in NAMES {
            for name in *names {
                let Some(file) = theme.load_icon(name).and_then(|path| std::fs::read(path).ok()) else {
                    continue;
                };
                for image in xcursor::parser::parse_xcursor(&file).unwrap_or_default() {
                    let pixels = image
                        .pixels_rgba
                        .chunks_exact(4)
                        .map(|p| u32::from_le_bytes([p[0], p[1], p[2], p[3]]));
                    images.entry(fingerprint(image.width, image.height, pixels)).or_insert(*kind);
                }
            }
        }
        Self { images }
    }

    pub fn len(&self) -> usize {
        self.images.len()
    }

    pub fn by_name(name: &str) -> Option<CursorKind> {
        if name.is_empty() {
            return None;
        }
        let known = NAMES.iter().find(|(_, names)| names.contains(&name)).map(|(kind, _)| *kind);
        Some(known.unwrap_or(CursorKind::Precise))
    }

    pub fn by_image(&self, width: u16, height: u16, pixels: &[u32]) -> CursorKind {
        let key = fingerprint(width.into(), height.into(), pixels.iter().copied());
        // Không nhận ra thì giữ nguyên con trỏ thật cho an toàn
        self.images.get(&key).copied().unwrap_or(CursorKind::Precise)
    }
}

fn fingerprint(width: u32, height: u32, pixels: impl Iterator<Item = u32>) -> u64 {
    let mut hasher = DefaultHasher::new();
    (width, height).hash(&mut hasher);
    pixels.for_each(|p| p.hash(&mut hasher));
    hasher.finish()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names() {
        assert_eq!(Classifier::by_name("hand2"), Some(CursorKind::Link));
        assert_eq!(Classifier::by_name("sb_h_double_arrow"), Some(CursorKind::Precise));
        assert_eq!(Classifier::by_name(""), None);
    }

    #[test]
    fn unknown_image_keeps_real_cursor() {
        let classifier = Classifier { images: HashMap::new() };
        assert!(!classifier.by_image(1, 1, &[0xff00_0000]).replaceable());
    }
}
