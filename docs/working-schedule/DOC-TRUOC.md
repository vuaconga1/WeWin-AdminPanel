# Lịch làm việc nhân viên · WeWIN Admin

Trang lịch lấy danh sách từ Dashboard_Working_Hours, cột B là ID, C là tên và D là Link report. Mỗi file được kiểm tra với ID ở Hồ sơ!D7 rồi đọc Lịch sử gửi báo cáo. Tên team lấy theo ID ở Dashboard_Weekly_Report. Web giữ các dòng chưa nộp, thiếu link, không đọc được, sai ID hoặc có lịch sử lỗi. Nếu FILTER chỉ còn nhãn Link, nguồn hyperlink được tra ở cột J của Dashboard_Weekly_Report theo cùng ID.

Màn hình có thanh tuần trước, tuần sau, nút Tuần này và ô tìm theo tên, ID hoặc team. Ca 1 và Ca 2 dùng màu riêng. Lần đồng bộ đầu đọc tuần sau, tuần hiện tại, tám tuần trước, và các tuần cũ hơn nếu còn tìm được bản nộp trong file report của danh sách hiện tại. Các lần chạy sau cung cấp dữ liệu của những tuần còn đọc được. Nếu một tuần cũ không còn ở nguồn và đã có trên website, bản đã lưu vẫn còn để tra cứu. Lịch cũ được dựng theo danh sách nhân viên hiện còn trên dashboard tại lúc đồng bộ. Một báo cáo có nhiều bản nộp cho cùng tuần sẽ dùng khối hợp lệ nằm dưới cùng trong tab lịch sử.

## Bạn quản lý website làm trước

Gói dùng Node.js và PostgreSQL như Sale Pipeline. Giữ cơ chế đăng nhập của Admin Panel. Tạo một khoá riêng cho lịch làm việc và đặt WORK_SCHEDULE_SYNC_SECRET ở backend, dài tối thiểu 32 ký tự. Có thể tạo bằng:

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Chạy schema.sql bằng đúng role backend dùng đọc và ghi bảng. Với DB có API tự động, giữ bảng ở schema chỉ backend truy cập hoặc bảo đảm không có policy đọc cho anon/authenticated. Dùng DATABASE_URL của website và thư viện pg đã có từ Sale Pipeline. Chép working-schedule-server.mjs vào src/server rồi gắn hai route như sau. Thay đường import hàm xác thực bằng hàm của dự án, dùng đúng cơ chế đang xác nhận quyền admin cho Sale Pipeline.

**src/app/api/admin/working-schedule/route.ts**

```ts
import { createWorkingScheduleHandler } from '@/server/working-schedule-server.mjs';
import { isAdminRequest } from '@/server/auth';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const GET = createWorkingScheduleHandler(isAdminRequest);
```

**src/app/api/internal/working-schedule/sync/route.ts**

```ts
import { receiveWorkingSchedule } from '@/server/working-schedule-server.mjs';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const POST = receiveWorkingSchedule;
```

Giữ POST đường /api/internal/working-schedule/sync qua được middleware đăng nhập tương tác để nhận cookie-less request đã ký HMAC từ Apps Script. Chỉ áp dụng cho phương thức và đường dẫn đó. Không cho phép đổi hướng URL. Giữ GET và trang hiển thị sau kiểm tra admin. Dùng template phục vụ HTML nội bộ của Sale Pipeline để phục vụ working-schedule.html tại /admin/working-schedule/view, với Content-Type text/html và Cache-Control private, no-store. Đặt mục **Lịch làm việc** cạnh **Sale Pipeline**, rồi nhúng view cùng miền bằng cơ chế đang dùng cho Sale Pipeline. Chia sẻ khóa qua kênh riêng cho người cài Apps Script.

## Người quản lý WEWIN MANAGEMENT làm sau

Trong dự án Apps Script đang gắn với bảng trung tâm **WEWIN MANAGEMENT**, thêm một file script WorkingScheduleSync và dán WorkingScheduleSync.gs. Dùng tài khoản có quyền đọc các file report. Vào **Cài đặt dự án → Thuộc tính tập lệnh** và thêm:

| Thuộc tính | Giá trị |
| --- | --- |
| WORK_SCHEDULE_SYNC_URL | https://admin.wewin.edu.vn/api/internal/working-schedule/sync |
| WORK_SCHEDULE_SYNC_SECRET | Khóa do người quản lý web đặt ở backend |
| WORK_SCHEDULE_OPERATOR_EMAIL | Email của tài khoản được phép bật lịch đồng bộ |

Sau khi endpoint thật sẵn sàng nhận dữ liệu, ở trình chỉnh sửa chọn batDongBoLichNhanVien và bấm **Chạy**. Hàm gửi bản đầu và tạo lịch chạy mỗi giờ sau khi website xác nhận. Có thể chạy lại thủ công để cập nhật ngay. Trình chỉnh sửa dự án có mục **Kích hoạt** để xóa trigger dongBoLichNhanVien_ nếu cần dừng đồng bộ.

## Kiểm tra

1. Vào Lịch làm việc bằng tài khoản admin web. Tra ba tuần liên tiếp, đối chiếu ca với lịch sử report của từng tuần. Nút Làm mới đọc bản gần nhất từ máy chủ.
2. Kiểm tra một nhân viên chưa nộp vẫn có dòng, một nhân viên có lịch cả tuần 0 giờ vẫn hiện Đã nộp, và một link sai ID hiện Cần đối chiếu ID report.
3. Nếu nhật ký báo HTTP 403, đối chiếu khóa ở hai đầu và middleware của đúng đường POST. Nếu HTTP 503, kiểm tra DB và schema đã chạy.

Mo-thu.html dùng số liệu giả lập để thử giao diện ngoại tuyến. Dữ liệu thật chỉ xuất hiện sau khi người quản lý web triển khai API, rồi người quản lý Sheet bật đồng bộ.
