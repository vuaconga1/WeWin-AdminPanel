# Lịch nghỉ nhân sự · WeWIN Admin Panel

Tab **Lịch nghỉ** đặt kế bên **Lịch làm việc** trên Trang chủ (`/`), chỉ xem trực tiếp dữ liệu từ tab **`Biểu mẫu nghỉ phép`** của file **`Thông tin nhân sự`** (tài khoản `it@wewin.edu.vn`).

- **Quyền mặc định:** Nhóm điều hành (`ADMIN`, `OFFICE`, `ACA`, `MARKETING`, `LEADER`). `TEACHER` / `TA` không xem mặc định (Admin có thể cấp riêng từng tài khoản tại `/admin/accounts/[id]/permissions`).
- **Bảo mật dữ liệu:** Cả Apps Script lẫn server đều tự bỏ qua các cột bị ẩn (như cột `D`) và **ẩn hoàn toàn cột `Địa chỉ email`** — email không gửi lên server và không hiển thị trên web.

## 1. Phía server (VPS / Backend)

1. Chạy migration Prisma `20261224150000_leave_schedule` (tạo bảng `wewin_leave_schedule` với RLS).
2. Tạo khóa bí mật riêng `LEAVE_SYNC_SECRET` (tối thiểu 32 ký tự hex):
   ```sh
   node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
   ```
3. Thêm `LEAVE_SYNC_SECRET` vào `.env` trên VPS và restart PM2 `wewin-admin`.

## 2. Phía IT (`it@wewin.edu.vn`)

1. Mở file Google Sheet **Thông tin nhân sự** (`1Ag2xd55ppx3lBhkAg2wPOGVxfs6whJu7uhzb6Dh2X7w`) bằng tài khoản `it@wewin.edu.vn` → **Tiện ích mở rộng → Apps Script** *(hoặc tạo project Apps Script riêng dưới tài khoản `it@wewin.edu.vn`)*.
2. Tạo 1 file mới `LeaveScheduleSync.gs` và dán toàn bộ nội dung [LeaveScheduleSync.gs](./LeaveScheduleSync.gs).
3. Vào **Cài đặt dự án → Thuộc tính của tập lệnh**, thêm:

| Thuộc tính | Giá trị |
|---|---|
| `LEAVE_SYNC_URL` | `https://admin.wewin.edu.vn/api/internal/leave-schedule/sync` |
| `LEAVE_SYNC_SECRET` | Khóa 32+ ký tự khớp với biến `LEAVE_SYNC_SECRET` trên server |
| `LEAVE_OPERATOR_EMAIL` | `it@wewin.edu.vn` |
| `LEAVE_SHEET_ID` | *(tùy chọn, mặc định `1Ag2xd55ppx3lBhkAg2wPOGVxfs6whJu7uhzb6Dh2X7w`)* |
| `LEAVE_TAB_NAME` | *(tùy chọn, mặc định `Biểu mẫu nghỉ phép`)* |

4. Chọn hàm `xemTruocLichNghi` chạy thử để xem log số dòng/cột (đã bỏ email & cột ẩn).
5. Chọn hàm `batDongBoLichNghi` và bấm **Chạy**: gửi ngay lượt đầu và cài lịch tự động mỗi 15 phút (kèm trigger `onFormSubmit` nếu cài trực tiếp trong file Sheet). Dùng `tatDongBoLichNghi` để dừng đồng bộ.
