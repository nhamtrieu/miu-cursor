/**
 * Con trỏ gốc đang có hình gì: đây là cách mèo biết bên dưới là nút, ô chữ hay đang tải.
 * "precise" = mọi hình đặc biệt khác (chữ thập, mũi tên co giãn, con trỏ riêng của ứng dụng).
 */
export type CursorKind = "default" | "link" | "text" | "busy" | "drag" | "no" | "precise";

/** Ảnh chụp đầu vào mỗi khung hình. Các bộ đếm chỉ tăng, engine tự lấy hiệu. */
export interface InputState {
  x: number;
  y: number;
  /** bit 1 = trái, 2 = giữa, 4 = phải */
  buttons: number;
  left: number;
  middle: number;
  right: number;
  scroll: number;
  /** Chỉ đếm số lần gõ, không bao giờ biết là phím gì. */
  keys: number;
  kind: CursorKind;
}

export const emptyInput = (): InputState => ({
  x: 0, y: 0, buttons: 0, left: 0, middle: 0, right: 0, scroll: 0, keys: 0, kind: "default",
});
