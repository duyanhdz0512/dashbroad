# Daily Dashboard

App Windows và Android theo dõi lịch trong ngày từ Google Calendar: đánh dấu Done/Skip, tab Missed 14 ngày, deadline, ghi chú theo ngày, widget nhỏ luôn nổi ở góc màn hình, nhắc giờ bằng thông báo hệ thống.

Dấu tick, ghi chú và deadline đồng bộ giữa PC và điện thoại qua một file ẩn trong Google Drive của bạn.

Stack: Tauri 2 (desktop + Android), HTML/CSS/JS thuần (không framework, không web font), backend Rust gọi Google Calendar API v3 (chỉ đọc).

## Cài đặt

1. Vào trang **Releases** của repo, tải `DailyDashboard_x.y.z_x64-setup.exe` ở bản mới nhất. (Bản thử nghiệm chưa phát hành: tab **Actions** → lần chạy `build` mới nhất → artifact `DailyDashboard-windows`.)
2. Chạy file cài đặt. Bộ cài chưa ký số nên Windows SmartScreen sẽ cảnh báo: bấm **More info → Run anyway**.
3. Lần đầu mở, app hiện hộp **Connect Google Calendar**. Làm theo mục dưới đây.

## Thu nhỏ: widget tự thu gọn (bản PC)

Bấm nút thu nhỏ (—) hoặc **Mini mode**: cửa sổ biến thành widget nhỏ ở góc màn hình, vài giây sau **thu gọn thành một vạch mảnh (8 px) dính sát mép màn hình** ngay cạnh góc đó. Màu vạch là màu loại việc đang làm, phần tô màu là thời gian còn lại.

- **Gọi lại, không cần bấm:** đẩy chuột hẳn sang mép màn hình chỗ vạch đó (chuột dừng ở mép nên rất dễ trúng). Rê chuột lên widget thì nó không thu lại, **rời chuột ra khoảng 1,5 giây sau là thu gọn tiếp** (app tự theo dõi vị trí chuột, không phụ thuộc cửa sổ có nhận focus hay không).
- **Phím tắt:** `Ctrl+Alt+D` ở bất kỳ đâu để mở/thu widget. Đổi phím trong `config.json` (`"hotkey"`, để trống để tắt), khởi động lại app.
- **Tự hiện:** 5 phút trước mỗi khối (nếu bật reminders) và khi một khối vừa hết giờ chưa đánh dấu (vạch chuyển cam).
- **Thời gian chờ:** ⚙ → **Widget hides after** (3 / 5 / 10 / 30 giây / never).
- **Về cửa sổ đầy đủ:** nút **Expand** trên widget, hoặc chuột phải icon ở khay → **Show Daily Dashboard**. Chuột phải → **Quit** để thoát hẳn.
- Vạch nằm ở mép trái/phải màn hình, không đụng góc "Show desktop" của Windows (góc phải dưới của taskbar).

## Tự cập nhật (bản PC)

App tự kiểm tra bản mới 15 giây sau khi mở và mỗi 6 giờ (hoặc ⚙ → **Check for updates**). Khi có bản mới, nút **Update x.y.z** hiện cạnh dòng trạng thái, bấm vào để cài: app đóng, cài đè, rồi tự mở lại. Dấu tick, ghi chú, đăng nhập giữ nguyên.

- Bản cập nhật được **ký số**: app chỉ cài file có chữ ký khớp khoá công khai trong `src-tauri/tauri.conf.json`. Khoá bí mật nằm trong secret `TAURI_SIGNING_PRIVATE_KEY` của repo, không có trong code. Mất khoá này thì các bản đã cài không tự cập nhật được nữa (phải cài tay một lần với khoá mới).
- Cần repo ở chế độ **public** để app tải được file mà không phải nhúng token.
- **Phát hành bản mới:** tab **Actions** → workflow `release` → **Run workflow**, nhập số phiên bản cao hơn bản trước (ví dụ `0.2.0`) và ghi chú thay đổi. Workflow build bản Windows có chữ ký, tạo `latest.json`, build APK và đưa tất cả lên trang Releases.
- Android chưa tự cập nhật: tải APK mới ở trang Releases và cài đè.

## Tạo Google OAuth client (làm một lần, chỉ bạn làm được)

1. Vào https://console.cloud.google.com, tạo project mới (ví dụ `daily-dashboard`).
2. **APIs & Services → Library**, bật (**Enable**) cả hai: **Google Calendar API** và **Google Drive API** (Drive dùng cho đồng bộ PC ↔ điện thoại).
3. **APIs & Services → OAuth consent screen** (giao diện mới gọi là **Google Auth Platform**):
   - User type: **External**. Điền tên app, email hỗ trợ.
   - **Data access / Scopes**: thêm `https://www.googleapis.com/auth/calendar.readonly` và `https://www.googleapis.com/auth/drive.appdata`.
     `drive.appdata` chỉ cho app đọc/ghi một thư mục ẩn của riêng nó trong Drive, không thấy file nào khác của bạn.
   - **Audience**: bấm **Publish app** để chuyển sang **In production**.
     Nếu để ở **Testing**, Google sẽ huỷ đăng nhập sau 7 ngày và app sẽ báo "Google Calendar needs to reconnect" mỗi tuần.
     Ở chế độ In production nhưng chưa xác minh, lúc đăng nhập Google hiện cảnh báo "Google hasn't verified this app": bấm **Advanced → Go to … (unsafe)**. App của chính bạn nên việc này an toàn.
4. **Credentials → Create credentials → OAuth client ID → Application type: Desktop app**, rồi **Download JSON**.
5. Trong app: **Choose client JSON…** chọn file vừa tải, rồi **Sign in with Google**. Trình duyệt mở ra, đăng nhập, xong quay lại app.

Refresh token lưu trong **Windows Credential Manager** (mục `DailyDashboard`), không lưu ra file.

## Cài trên Android

1. Tab **Actions**, lần chạy `build` mới nhất, tải artifact `DailyDashboard-android` (file `DailyDashboard-android-arm64.apk`, cho điện thoại ARM 64-bit, tức gần như mọi máy từ 2017 trở lại đây).
2. Mở file APK trên điện thoại, cho phép "cài ứng dụng không rõ nguồn gốc" khi được hỏi.
3. Trong app: ⚙ → **Google client setup…**, chọn cùng file client JSON đã dùng cho bản PC (chép file sang điện thoại), rồi **Sign in with Google**. Trình duyệt mở ra, đăng nhập xong thì **tự quay lại app** (Android không tự chuyển về).

Trên Android không có Mini mode, badge taskbar và tự mở khi bật máy.

**Cập nhật bản mới:** nếu repo chưa có secret ký APK, mỗi lần CI build dùng một khoá ký khác, nên Android sẽ không cho cài đè. Khi đó gỡ bản cũ rồi cài bản mới. Dữ liệu không mất vì đã đồng bộ lên Drive (chỉ phải chọn lại client JSON và đăng nhập lại).
Muốn cài đè được, tạo một khoá ký cố định (cần JDK):

```bash
keytool -genkeypair -keystore dd.jks -alias dd -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=Daily Dashboard"
base64 -w0 dd.jks   # Windows PowerShell: [Convert]::ToBase64String([IO.File]::ReadAllBytes("dd.jks"))
```

rồi thêm 3 secret ở **Settings → Secrets and variables → Actions** của repo: `ANDROID_KEYSTORE_BASE64` (chuỗi base64 ở trên), `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` (`dd`). Giữ file `dd.jks` cẩn thận.

## Đồng bộ PC ↔ điện thoại

- Dữ liệu nằm trong file `daily-dashboard-sync.json` ở thư mục ẩn **appDataFolder** của Google Drive (không hiện trong drive.google.com).
- App đồng bộ khi mở, 4 giây sau mỗi lần bấm, mỗi 3 phút, khi bấm Refresh, và khi mở lại app trên điện thoại. ⚙ → **Sync now** để đồng bộ ngay.
- Gộp theo **từng ngày**: nếu cùng một ngày bị sửa trên cả hai máy trước khi kịp đồng bộ, bản sửa sau cùng thắng và bản kia mất. Deadline gộp theo từng deadline; deadline đã xoá để lại dấu xoá 90 ngày để không "sống lại".
- Ai đã đăng nhập bản PC trước khi có tính năng này sẽ thấy "Sync needs Drive permission – sign in again": bấm **Reconnect** và đồng ý thêm quyền Drive.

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

## Giới hạn đã biết

- **Nhắc giờ trên Android chỉ chạy khi app đang mở** (hoặc vừa ở nền). Android tắt app chạy nền nên vòng kiểm tra 10 giây ngừng. Cách sửa đúng là đặt lịch thông báo trước với hệ thống, để làm ở bước sau.
- **Widget màn hình chính trên Android chưa có.** Phải viết bằng Kotlin (AppWidget) riêng, không dùng lại được giao diện web.
- Đăng nhập Google trên Android dùng chung cách của bản PC (OAuth client loại Desktop, redirect về `127.0.0.1`). Cách này chưa được thử trên máy thật. Nếu Google từ chối, phải chuyển sang OAuth client loại Android và viết thêm plugin Kotlin.

## Khác với đặc tả gốc

- Tab Missed luôn tải đủ các tuần chạm vào 14 ngày gần nhất (đặc tả chỉ tải trước tuần trước/sau, sẽ thiếu dữ liệu vào đầu tuần).
- Đổi Mini mode không dựng lại cửa sổ (Tauri đổi trực tiếp kích thước, viền, luôn nổi), nên không cần cơ chế chống vòng lặp reload.
- Kéo widget dùng `data-tauri-drag-region` (WebView2 trong Tauri không hỗ trợ `-webkit-app-region`).
- Thanh trên cùng chia 2 hàng (hàng 7 ô ngày riêng), vì 1 hàng không đủ chỗ ở 1280px.
- "Start with Windows" bật sẵn ở lần chạy đầu, tắt được trong menu ⚙.
- Lưu trữ là file cục bộ, có hàng đợi ghi tự thử lại mỗi 30 giây nếu ghi lỗi.
