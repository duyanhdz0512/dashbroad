# Daily Dashboard

App desktop Windows theo dõi lịch trong ngày từ Google Calendar: đánh dấu Done/Skip, tab Missed 14 ngày, deadline, ghi chú theo ngày, widget nhỏ luôn nổi ở góc màn hình, nhắc giờ bằng thông báo hệ thống.

Stack: Tauri 2, HTML/CSS/JS thuần (không framework, không web font), backend Rust gọi Google Calendar API v3 (chỉ đọc).

## Cài đặt

1. Vào tab **Actions** của repo, mở lần chạy `build` mới nhất trên nhánh `main`, tải artifact `DailyDashboard-windows`.
2. Chạy file `Daily Dashboard_x.y.z_x64-setup.exe`. Bộ cài chưa ký số nên Windows SmartScreen sẽ cảnh báo: bấm **More info → Run anyway**.
3. Lần đầu mở, app hiện hộp **Connect Google Calendar**. Làm theo mục dưới đây.

## Tạo Google OAuth client (làm một lần, chỉ bạn làm được)

1. Vào https://console.cloud.google.com, tạo project mới (ví dụ `daily-dashboard`).
2. **APIs & Services → Library**, tìm **Google Calendar API**, bấm **Enable**.
3. **APIs & Services → OAuth consent screen** (giao diện mới gọi là **Google Auth Platform**):
   - User type: **External**. Điền tên app, email hỗ trợ.
   - **Data access / Scopes**: thêm `https://www.googleapis.com/auth/calendar.readonly`.
   - **Audience**: bấm **Publish app** để chuyển sang **In production**.
     Nếu để ở **Testing**, Google sẽ huỷ đăng nhập sau 7 ngày và app sẽ báo "Google Calendar needs to reconnect" mỗi tuần.
     Ở chế độ In production nhưng chưa xác minh, lúc đăng nhập Google hiện cảnh báo "Google hasn't verified this app": bấm **Advanced → Go to … (unsafe)**. App của chính bạn nên việc này an toàn.
4. **Credentials → Create credentials → OAuth client ID → Application type: Desktop app**, rồi **Download JSON**.
5. Trong app: **Choose client JSON…** chọn file vừa tải, rồi **Sign in with Google**. Trình duyệt mở ra, đăng nhập, xong quay lại app.

Refresh token lưu trong **Windows Credential Manager** (mục `DailyDashboard`), không lưu ra file.

## Dữ liệu nằm ở đâu

`%APPDATA%\DailyDashboard\`

| File | Nội dung |
|---|---|
| `config.json` | Bảng loại việc (emoji → tên, màu) và danh sách calendar id. Sửa xong thì khởi động lại app. |
| `google_client.json` | OAuth client bạn đã chọn |
| `data\days\YYYY-MM-DD.json` | Trạng thái done/skip/drop và ghi chú từng ngày |
| `data\deadlines\<id>.json` | Deadline |

Nút ⚙ → **Open data folder** mở thư mục này. Nếu muốn Claude đọc được dấu tick và ghi chú, cấp cho Claude quyền đọc thư mục `data`.

## Phát triển

```bash
npm install
npm run dev          # chạy app Tauri
npm test             # unit test phần logic (src/core.js)
cargo test --manifest-path src-tauri/Cargo.toml
```

Mở `src/index.html` qua một static server bất kỳ (ví dụ `python -m http.server` trong thư mục `src`) sẽ chạy ở **chế độ xem trước** với dữ liệu mẫu, không cần Tauri hay Google.

## Khác với đặc tả gốc

- Tab Missed luôn tải đủ các tuần chạm vào 14 ngày gần nhất (đặc tả chỉ tải trước tuần trước/sau, sẽ thiếu dữ liệu vào đầu tuần).
- Đổi Mini mode không dựng lại cửa sổ (Tauri đổi trực tiếp kích thước, viền, luôn nổi), nên không cần cơ chế chống vòng lặp reload.
- Kéo widget dùng `data-tauri-drag-region` (WebView2 trong Tauri không hỗ trợ `-webkit-app-region`).
- Thanh trên cùng chia 2 hàng (hàng 7 ô ngày riêng), vì 1 hàng không đủ chỗ ở 1280px.
- "Start with Windows" bật sẵn ở lần chạy đầu, tắt được trong menu ⚙.
- Lưu trữ là file cục bộ, có hàng đợi ghi tự thử lại mỗi 30 giây nếu ghi lỗi.
