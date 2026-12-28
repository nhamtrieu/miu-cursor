# Miu Cursor

**Tiếng Việt** | [English](README.en.md)

Biến con trỏ chuột thành một con vật nhỏ sống trên desktop (12 màu mèo, cùng chó, shiba, cáo, thỏ, gấu, hamster): đi theo chuột, vung chân khi click, lăn tròn khi cuộn,
bám vào khi kéo thả, rình nút bấm, gõ phím cùng bạn, chóng mặt khi bị lắc mạnh và ngủ khi để yên.

| Hệ điều hành | Yêu cầu | Trạng thái |
| --- | --- | --- |
| Linux | Phiên **X11** (Ubuntu: chọn "Ubuntu on Xorg"). Wayland không cho ứng dụng theo dõi chuột toàn màn hình | Dùng hằng ngày |
| Windows | 10 trở lên | Mở và hiện hình đúng trên máy thử của GitHub, **chưa thử thao tác chuột** |
| macOS | 13 trở lên, Intel hoặc Apple Silicon | Mở và hiện hình đúng trên máy thử của GitHub, **chưa thử thao tác chuột** |

Giao diện có tiếng Việt và tiếng Anh, mặc định theo ngôn ngữ của máy; đổi ở đầu phần Cài đặt.

## Chạy

```sh
pnpm install
pnpm tauri dev                 # chạy thử
pnpm tauri build               # đóng gói cho hệ điều hành đang dùng, vào src-tauri/target/release/bundle
pnpm test                      # test engine
```

Trang thử trong trình duyệt: `pnpm dev` rồi mở http://localhost:1430/playground.html. Thêm `?yaw=0.9&t=0.2&coat=muop`
để khoá hướng, dừng hình và đổi bộ lông.

Ctrl+Alt+M bật / tạm dừng. Các mục khác nằm ở biểu tượng trên khay hệ thống. `miu-cursor --settings` mở luôn cài đặt.

Bản cho macOS phải build trên macOS. `.github/workflows/build.yml` build cả ba hệ trên GitHub
và chạy thử 15 giây trên Windows và macOS (xem `smoke.png` trong Artifacts).

## Khác nhau giữa các hệ điều hành

- **Windows**: thay hẳn con trỏ hệ thống bằng hình rỗng, nên có một tiến trình `miu-cursor` thứ hai chỉ để trả lại con
  trỏ nếu app bị tắt đột ngột. Nếu lỡ mất con trỏ: mở lại app, hoặc đăng xuất rồi đăng nhập. Con trỏ thật tự hiện lại
  trên Start, Task View, UAC và màn hình khoá.
- **macOS**: ẩn con trỏ bằng API riêng của Apple (`SetsCursorInBackground`), nên không đưa lên App Store được và có thể
  hỏng ở bản macOS sau. Bản build ký ad-hoc: lần đầu mở phải vào System Settings → Privacy & Security → Open Anyway.
  Không cần cấp quyền Trợ năng.

## Giữ mèo hiện trong Overview (phím Super)

GNOME Shell ẩn mọi cửa sổ nổi khi mở Overview, ứng dụng không tự cản được nên cần một extension nhỏ (GNOME 46):

```sh
pnpm extension:install           # bỏ qua nếu đã cài file .deb
# Alt+F2, gõ r, Enter để nạp lại GNOME Shell (X11)
gnome-extensions enable miu-cursor@nham
```

Không cài thì mèo tạm biến mất trong Overview, còn con trỏ thật tự hiện lại.

## Cấu trúc

- `src/engine/` – TypeScript thuần, không biết gì về Tauri
  - `pose.ts` tư thế, `clips.ts` từng hành động, `render.ts` bộ xương 2.5D → Canvas 2D
  - `coats.ts` loài và bộ lông, `brain.ts` chọn hành động và di chuyển, `shake.ts` nhận diện lắc, `yarn.ts` cuộn len, `sounds.ts` âm thanh tổng hợp
- `src/app/` – cửa sổ mèo, cửa sổ cài đặt, trang thử
- `src-tauri/src/desktop/` – phần native, mỗi hệ một `Desktop` cùng bộ hàm: `x11.rs` (kèm `x11_cursor.rs` đoán loại con
  trỏ từ hình), `windows.rs`, `macos.rs`; kiểu dùng chung ở `mod.rs`
- `gnome-extension/` – extension giữ mèo trong Overview

Thêm hành động mới: thêm một mục trong `CLIPS`, rồi gọi nó ở `Brain.choose`. Thêm bộ lông: thêm một mục trong `COATS`. Thêm
loài: thêm một mục trong `ANIMALS` (kiểu tai, đuôi, mõm, tiếng kêu).

## Riêng tư

App chỉ đếm **số lần** gõ phím để mèo gõ theo; mã phím không được đọc hay lưu. Không có kết nối mạng.

## Gỡ lỗi

Trên Linux, `MIU_DEBUG=1 miu-cursor` in ra tên và loại con trỏ mỗi khi nó đổi hình.
