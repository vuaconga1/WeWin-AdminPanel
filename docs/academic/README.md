# Học vụ WeWIN: bàn giao và chạy thử

Tab Học vụ chỉ xem, dùng tài khoản Admin Panel có vai trò **ADMIN** hoặc **ACA**. Code không chỉnh Google Sheets, không dùng Web App Apps Script, không gửi mail hay Zalo. Sale Pipeline dùng dữ liệu, route và keys riêng.

## Cách đọc dashboard

- Năm tab lớp học dùng chung bộ lọc cơ sở, lớp/giáo viên và tình trạng. Các thẻ số tổng hợp theo cơ sở, không phụ thuộc từ khóa hoặc tình trạng. Lớp có từ `Tutor` trong tên vào nhóm Tutor; lớp chưa xác minh không tính vào tổng.
- Tab thứ 6 **Tracking Test** (`GET /api/admin/academic/test-tracking`) đọc trực tiếp file Google Sheet `TEST TRACKING_WEWIN 2026` ở chế độ chỉ xem (mặc định qua `ACADEMIC_TEST_TRACKING_SHEET_ID`, cache 60s, `?fresh=1` tải mới), tự bỏ tab mẫu và tab ẩn. Mặc định lọc **Tháng hiện tại & tháng tiếp theo**, hỗ trợ xem nhóm **Quá hạn / Chưa xong tháng trước** và chỉ hiển thị **Lịch Họp PH (+14 ngày)** cho các bài `Final` / `Final Test`.
- Mini/Mocktest dùng điểm dạng `điểm/tối đa`: trung bình các kỹ năng đã nhập của mỗi học viên đang học, rồi trung bình giữa học viên có điểm. Dùng bài có ngày mới nhất nếu các bài có điểm đều có ngày; nếu không, dùng bài có điểm cuối theo thứ tự bảng. Điểm trống không tính là 0; lớp dưới 60% được xác định trước khi làm tròn phần trăm hiển thị.
- Báo bài/điểm danh dùng các ngày đã qua (UTC+7) xuất hiện trong một trong hai bản hiện tại. Điểm danh ghi nhận ít nhất một trạng thái trong ngày, không xác nhận đủ cả lớp. Nếu một nguồn không đọc được hoặc chưa đồng bộ, không suy ra lớp thiếu; cũng không phát hiện được buổi vắng ở cả hai nguồn. Nhận xét đếm học viên đang học có ít nhất một trường nhận xét.
- Có thể dùng nguyên `Code.gs`, Script Properties và trigger hiện tại khi cập nhật riêng dashboard. Ngày khai giảng và mục tiêu Tutor chưa có trong nguồn đồng bộ, nên hiển thị `—`. Không cần migration mới.

## Phía quản lý Admin Panel

1. Review riêng feature branch. Triển khai thử với **PostgreSQL biệt lập**, cho migration Academic chạy theo pipeline Prisma của repo. Không dùng mật khẩu sản xuất hoặc `env.download` trong Git. Bản preview có dữ liệu học viên thật chỉ dùng khi WeWIN đã phê duyệt nơi lưu và quyền truy cập; dùng dữ liệu giả để thử trước.
2. Cấu hình hai bí mật riêng `ACADEMIC_SYNC_SECRET_NTL` và `ACADEMIC_SYNC_SECRET_XVNT` (mỗi giá trị từ 32 ký tự ngẫu nhiên trở lên). Không chia sẻ qua log, HTML hoặc môi trường client. Dừng nhận bằng cách gỡ hai key và dừng trigger bên Google; dữ liệu đã lưu không tự xóa.
3. `POST /api/internal/academic/sync` nhận JSON từ Apps Script, HMAC-SHA256 trên `branch + newline + Unix seconds + newline + raw body`. Bản cũ hơn cùng lớp/mục/kỳ không ghi đè được bản mới. Sau mỗi sync thành công, server ghi thêm snapshot lean `section=metrics` (theo ngày UTC+7) để overview tránh đọc lại JSON live nặng; nếu metrics thiếu/khác ngày thì overview tự tính lại như trước. `GET /api/admin/academic` chỉ cho phiên ADMIN/ACA, HTTP `private, no-store`, kèm TTL in-process ~30s (invalidate khi sync). `src/server/academic/index.html` được phục vụ cùng domain, không phải upload vào thư mục public.

## Phía IT: Apps Script NTL và XVNT

Tạo hai project riêng; dán cùng [Code.gs](./Code.gs). Không thay code sẵn có trong master hay Class Profile. Đặt múi giờ project UTC+7. Điền thuộc tính riêng cho mỗi project:

| Script Property | Giá trị |
|---|---|
| `ACADEMIC_BRANCH` | `NTL` hoặc `XVNT` |
| `ACADEMIC_MASTER_ID` | ID bảng Danh sách lớp và học phí của chính cơ sở |
| `ACADEMIC_ACTIVE_FOLDER_IDS` | ID thư mục Class Profile **Active** của cơ sở; nhiều ID cách nhau bằng dấu phẩy. Không dùng thư mục cha có cả Archive. |
| `ACADEMIC_ARCHIVE_FOLDER_IDS` | ID Archive đã xác minh của cơ sở, nếu IT có quyền đọc. Tăng độ chắc chắn khi loại file Archive có link sót. Nếu không đọc được file và không xác nhận vị trí, nó bị gắn “Chưa xác minh” và không tính sĩ số. |
| `ACADEMIC_SYNC_URL` | URL HTTPS nhận của môi trường đích, kết thúc bằng `/api/internal/academic/sync`, không redirect |
| `ACADEMIC_SYNC_SECRET` | Khớp bí mật của đúng cơ sở tại backend |
| `ACADEMIC_PILOT_CLASSES` | Trên môi trường thử: một hoặc vài mã WW, phân cách bằng dấu phẩy. Khi bỏ lọc, bản danh sách cơ sở sẽ được thay bằng danh sách đầy đủ. Không dùng thử bộ lọc này trên trang đang vận hành diện rộng. |

1. Chạy `academicPreview` bằng tài khoản `it@wewin.edu.vn` để đối chiếu các số tổng và lớp chưa xác minh, không gửi dữ liệu ra ngoài. Chỉ IT cài trigger trong từng project.
2. Khi đã có API thử và cấu hình đúng, chạy `batDongBoHocVu`. Hàm gửi lượt đầu và cài trigger 5 phút sau khi nhận xác nhận. Dùng `tatDongBoHocVu` để dừng. “Làm mới” trên trang chỉ đọc PostgreSQL.
3. Đối chiếu tối thiểu một lớp mỗi cơ sở: tổng, danh sách, một ô điểm danh, Daily data, Mini/Mocktest, Feedback và báo bài so với Sheet. Chọn kỳ lịch sử và đối chiếu mã học viên đúng kỳ; nhận xét nằm trong bài/buổi cũ vẫn xem ở phần đó. Tab Feedback chỉ hiện nhận xét hiện tại vì không có tab archive Feedback riêng.
4. Đo độ trễ thực tế sau khi nhập dữ liệu. Mã nguồn ưu tiên file mới thay đổi do Drive ghi nhận và quét lại hiện tại theo vòng giờ; quota Apps Script, độ trễ Drive và số lớp đang thay đổi ảnh hưởng mục tiêu 5–15 phút. Lịch sử lấp dần theo vòng và kiểm tra lại hằng ngày. File không đọc được giữ bản tốt ở máy chủ (nếu có); không tính lớp chưa xác minh vào tổng đang học.

Chạy kiểm thử cục bộ với `node --import tsx --test docs/academic/test-academic.ts` và `npm run typecheck`. Thêm kiểm tra trên môi trường thử: phiên không đăng nhập/Office bị chặn cả trang lẫn API; lớp bị bỏ khỏi bản danh sách sẽ không truy cập được qua link cũ; retry gửi cùng bản không ghi đè; tab cũ không đổi. Nếu dữ liệu nguồn đổi cách đặt tên tab/cột, bổ sung fixture và adapter tương ứng, không gửi nguyên bảng để vá nhanh.
