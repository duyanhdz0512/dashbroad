# Giao diện: design system be/kem

Theo tài liệu design system be/kem (neumorphism) anh duyanh gửi ngày 2026-12-08. Chỉ lấy phần chung (mục 1–6, 10, 13–15). Các mục riêng của app Workflow (canvas, node, ticker, sổ tay prompt…) không áp dụng.

- Bảng màu: nền trang `#EEE6D9`, card `#F1EAE0`, khối nổi trong card `#E7DECD`, chữ `#1A1611` / phụ `#3A3527` / mờ `#5C5540`.
- Một màu nhấn duy nhất `#14847A` (teal) cho: đang chọn, nút chính, nút ✓ đã bật, vạch "now", vòng đếm khi không có khối.
- Bóng: card lớn dùng `--dv-shadow-raised`; mọi phần tử nhỏ hơn ~40px (nút, pill, ô ngày, ô nhập, thanh tiến độ) dùng `--dv-shadow-raised-sm`; trạng thái lún/disabled dùng `--dv-shadow-pressed`.
- Pill/tab: chưa chọn = nền card, chữ mờ; đã chọn = nền teal đặc, chữ `#F1EAE0`.
- Ô nhập: nổi (raised-sm), cao 38px, focus thêm viền teal 2px, placeholder đủ đậm (opacity 1).
- Modal: nền phủ `rgba(26,22,17,0.45)`, card giữa màn hình. Không dùng hộp thoại hệ điều hành.
- Công tắc: track 36×20, núm 16px, lề 2px đều.
- Badge "đỏ" (Missed > 0, deadline gấp): nền `rgba(192,70,63,0.12)` + chữ `#C0463F`.

## Điểm khác so với design system (cố ý)

- **Màu theo loại việc vẫn giữ** (đường ray, chấm, thanh theo loại, vòng đếm của khối đang chạy), vì nó mang thông tin chứ không phải trạng thái chọn. Đã đổi sang tông của bảng màu biểu đồ (xanh dương, đỏ, cam, tím, xanh lá) để hợp nền be. Sửa trong `config.json`.
- **Không còn chế độ tối**: design system chỉ có tông sáng, nên bỏ `prefers-color-scheme` của đặc tả gốc.
- Ngưỡng deadline: đỏ `#C0463F` (≤ 2 ngày/quá hạn), cam `#D97B29` thay cho vàng (≤ 7 ngày).
