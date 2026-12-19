# Lớp của tôi: hướng dẫn bàn giao và chạy thử

## Cập nhật Buổi học chỉ xem — dành cho người triển khai web

1. Review nhánh **feat/teacher-class-profile** và backup database. Bản nâng cấp này cần migration **20261218180000_class_read_cache** trước khi đưa mã mới vào sử dụng. Chạy Prisma generate, kiểm tra build trên DB thử riêng và dùng quy trình migrate deploy đã duyệt. Không chạy test-db trên dữ liệu thật.
2. Giữ **CLASS_WEB_MAX_MODE=READ_ONLY**. Giữ nguyên Connector IT V2, trigger, danh mục ALL, quyền và WeWINLIB. Không chạy bootstrap pilot để thu hẹp lại. Không phát hành tin nhắn. Không cần chỉnh các file Google Sheet.
3. Tải nền mặc định tắt. Bật CLASS_WEB_PRELOAD_NTL=true, nạp lại môi trường server. Sau khi kiểm tra thời gian chạy, số lượt và lỗi Apps Script mới bật CLASS_WEB_PRELOAD_XVNT=true. Đặt từng biến về false và nạp lại môi trường để dừng cấp việc nền; đọc theo yêu cầu vẫn chạy. Có thể quay lại bản web trước và giữ cột bổ sung, không cần xóa bảng/dữ liệu.
4. Luôn nhận việc lớp đang mở trước. V2 không có mã lượt chạy, vì vậy giới hạn tối đa hai lượt đọc nền trên mỗi cửa sổ trượt 180 giây từng cơ sở, kể cả khi đổi phạm vi. Không tăng trigger. Chỉ dùng READ trong phạm vi đã xác minh. Lớp đang/sắp học và còn lịch hôm nay được ưu tiên khi bản đọc đã quá 30 phút, sau đó tới lớp trống và bản quá 24 giờ. Thử lại lỗi đọc sau 5, 15 rồi 60 phút. Khi đồng bộ mới, giải phóng READ cũ, không tự chạy lại ghi/gửi.
5. Theo dõi ít nhất 48 giờ có giờ cao điểm. Đối chiếu ClassSyncJob (kind READ, actor preload hoặc connector, createdAt/updatedAt), ClassAssignment (lastReadAt, readFailures, retryReadAt), lịch sử thực thi của hai trigger. Đo P95 danh sách/chi tiết đã lưu <2 giây, độ trễ lớp mở 1–3 phút, tỷ lệ lớp chuẩn bị sẵn trước giờ học ≥95% sau lượt đầu. Nếu tải nền làm chậm đọc trực tiếp hoặc tăng lỗi, tắt theo cơ sở.
6. Nhờ hai GV và một TA (ít nhất một người ít dùng công nghệ) tự tìm lớp, xem điểm danh gần nhất, báo bài 12/12, điểm một học viên, nhận xét rồi quay về đổi lớp. Không hướng dẫn vị trí nút. Ghi lại bước vướng. Chưa mở WRITE/SEND khi hoàn tất bài thử này; cần phê duyệt riêng.

Kiểm thử bổ sung: `node --import tsx --test docs/class-web/test-reads.ts docs/class-web/test-view.ts`. Hướng dẫn dưới đây cho lần cài mới và các giai đoạn khác, không chạy lại khi đang dùng ALL.

### Kiểm tra bản sửa sau review 50ca97a

- Khi tắt preload, một lớp bị ẩn vì lỗi xác minh vẫn được đọc xác minh lại sau khi danh mục nguồn khớp và đến hạn. Thao tác này không mở quyền xem trước khi thành công. Lớp vừa mở được ưu tiên hơn retry của lớp không còn người xem.
- Buổi trước không có danh sách lưu: chỉ hiện học viên có bản ghi đúng ngày, không suy diễn sĩ số từ danh sách hiện tại. Khi có danh sách lưu, giữ danh sách đó và bổ sung mã có bằng chứng trong ngày.

- Khi cùng ngày có Daily hiện tại và điểm danh/báo bài trong kỳ lưu, mở **Buổi học** và so với **Lịch sử**. Ghép theo ngày và mã học viên, ưu tiên ô hiện tại hợp lệ, không đưa cả danh sách hôm nay vào buổi cũ. Ô trống, dấu gạch và lỗi công thức như #REF! không được tính là báo bài.
- Tắt cả hai công tắc tải trước khi kiểm tra retry theo yêu cầu. Tác vụ đọc do mở lớp vẫn được thử lại sau 5, 15 rồi 60 phút kể cả khi đã qua cửa sổ mở lớp 4 phút. Nếu mất phản hồi, ghi nhận lỗi khi phát hiện hết hạn hoặc khi lượt đồng bộ kế tiếp hủy tác vụ cũ. Không ép chạy lại ngay.
- V2 có thể trả invalidAssignment cho cả lỗi mở file tạm thời. Luôn chặn lớp ngay; chỉ sau khi xác minh lại đúng mã, file, cơ sở và quyền qua đồng bộ mới được xem bản lưu cũ ở READ_ONLY. Nếu xác minh thực sự thất bại thì không dùng lại bản cũ. Không sửa Apps Script V2, không thêm migration ngoài 20261218180000_class_read_cache.

## Production chỉ đọc

**Bản sửa phạm vi pilot:** Cập nhật cả server và file 01. Không cần migration hay thay file 02 cho bản sửa này. Chờ tác vụ đang chạy kết thúc, triển khai server trước rồi thay Connector. Giữ một Connector mỗi cơ sở. Khi đổi phạm vi, Connector tự đồng bộ lại trước khi nhận việc; không tự sửa CW_LAST_SCOPE. Lớp ngoài pilot không được nhận tác vụ, kể cả khi người khác đang mở lớp. Nếu nhật ký báo “Tác vụ ngoài phạm vi”, dừng lịch và kiểm tra phiên bản server, không ép gửi kết quả invalidAssignment.

Khởi động pilot không cho phép thiếu lớp. Khi đồng bộ định kỳ, cảnh báo “Đối chiếu mã lớp / file với ACA” liệt kê lớp không được xác minh. Đối chiếu liên kết J, ID file cũ/mới, mã lớp và danh mục ACA trước khi xử lý; không tự gắn lịch sử đang có vào file thay thế. Các lớp hợp lệ trong cùng lượt ALL vẫn được cập nhật.

**Khởi động nhanh cho hai dự án mới.** Mỗi dự án chỉ có một bộ mã Connector. Dán đè đúng năm tệp ClassWeb*.gs (hoặc dùng một bản gộp duy nhất thay cho cả năm, không để trùng hàm). Giữ nguyên các thuộc tính, thư viện và múi giờ. Không sửa hai dự án Học vụ.

1. Đăng nhập đúng tài khoản chạy bên dưới. NTL: ClassList / WW00296; XVNT: CL / WW00215. Cả hai bắt đầu dòng 13, cột C/D/E/F theo thứ tự GV1/GV2/TA1/TA2. Dùng `{"GV1":3,"GV2":4,"TA":[5,6]}`.
2. Cập nhật server hỗ trợ POST /api/internal/class-web/pilot trước, sau đó thay Connector và chạy **classWebStartReadOnly** một lần ở từng project. Không chạy thêm Preview, Tick hoặc Install. Hàm chỉ chấp nhận READ_ONLY và mã cụ thể, kiểm tra file, phân công và học viên, gửi phân công rồi cài trigger nếu khớp. Không dùng hai Connector cho một cơ sở. Pilot không thay lớp ngoài scope, nhưng lớp không còn được đồng bộ sẽ hết quyền sau 15 phút; không thu hẹp khi đang mở toàn cơ sở. Server cũ trả 404: không đổi sang sync để lách kiểm tra.
3. Xác nhận log có active:1 và trigger:classWebTick. Mở lớp ở /my-classes để yêu cầu đọc bảng chi tiết. Đối chiếu sau lượt trigger tiếp theo. Nếu lỗi kiểm tra mã lớp, tên, liên kết J, thư mục và danh mục ACA. classWebStop chỉ dừng lịch trong project hiện tại, không xóa dữ liệu.

### Riêng cho giai đoạn phát hành sau duyệt

Không cần thay WeWINLIB để chạy chỉ đọc. Khi chuẩn bị SEND, lưu bản dự phòng thư viện. Thêm **một tệp mới** library/WeWINClassWeb.gs vào WeWINLIB, không thay mã gốc và không dán vào Connector. Đối chiếu phiên bản mà cả hai Connector thực sự sử dụng. Thư viện dùng chung có thể ảnh hưởng nhiều lớp; không cập nhật trước khi review. Cấu hình ID Zalo rồi chạy classWebCheckLibrary khi vẫn READ_ONLY. Hàm kiểm tra hợp đồng hàm và thuộc tính, không kiểm tra gửi thật. Nếu không thấy Portal hoặc registry chưa khớp thì dừng; không tự bật gửi hoặc tái dùng khóa staging.

Bridge dùng lại chính sách tên lớp, xác minh cơ sở, mẫu báo cáo, xử lý điểm, mẫu và hash Zalo, cấu hình Attendance, ký/gửi Portal và mẫu email Office. Không gọi hàm quét và gửi lại toàn lớp. Connector vẫn ghi riêng từng hồ sơ đã xác minh, Attendance, nhật ký và hàng chờ cũ; chỉ hệ thống Zalo cũ gửi tin. ClassSyncJob quản lý retry Portal cho web, không chạy hàng chờ retry của Sheet. Không gửi thêm email nhật ký của menu cũ. Không bảo đảm chống gửi trùng giữa hai nơi thao tác.

- API: `https://admin.wewin.edu.vn/api/internal/class-web`.
- Server đặt `CLASS_WEB_MAX_MODE=READ_ONLY`. Thiếu hoặc sai giá trị cũng mặc định chỉ đọc. Sync/claim WRITE và SEND bị từ chối 403 trước transaction; các thao tác draft, preview, publish, unlock, discard cũng bị từ chối. Result của tác vụ WRITE/PUBLISH/VERIFY không được ghi nhận khi vượt giới hạn server.
- DTO lớp trả chế độ hiệu lực READ_ONLY và tắt các quyền sửa/phát hành khi server khóa, kể cả khi bản ghi cũ lưu chế độ khác.
- Dùng nguyên danh mục/roster từ bảng `wewin_academic_snapshot` mà hai dự án Academic đang đồng bộ. Không seed danh mục mẫu hoặc đổi URL, khóa, trigger của Academic, Apps Script cũ, Zalo hay Parent Portal.
- Tạo hai khóa production mới CLASS_WEB_SECRET_NTL/XVNT, khác nhau và khác staging/Academic/Sale. Giao qua tệp riêng quyền 600 trên VPS và tệp cục bộ giới hạn người dùng. Không đưa giá trị vào Git hoặc chat.
- Hai Connector mới cấu hình CLASS_WEB_MODE=READ_ONLY và dùng master/thư mục thật. Tài khoản chạy theo bản Connector này là `it@wewin.edu.vn`.
- Danh sách Lớp của tôi chỉ xuất hiện sau khi Connector gửi phân công hợp lệ. Web không tự suy đoán phân công GV/TA từ tên giáo viên trong Academic.
- Backup database trước migrate deploy. Không cần thêm migration cho biến chế độ. Chỉ thay CLASS_WEB_MAX_MODE khi có phê duyệt rõ ràng cho giai đoạn khác.

## 1. Cộng sự quản lý web

1. Dùng môi trường thử độc lập với PostgreSQL riêng, không dùng bản sao thông tin phụ huynh thật. Chạy migration Prisma theo quy trình repo và generate client. Cấu hình SESSION_SECRET và NEXT_PUBLIC_ADMIN_ORIGIN đúng origin HTTPS. Khai báo hai khóa server CLASS_WEB_SECRET_NTL / CLASS_WEB_SECRET_XVNT riêng biệt (32 byte ngẫu nhiên trở lên, mã hóa hex), không tái sử dụng khóa ACA/Sale. Không đưa khóa vào mã client hoặc Git.
2. Cần bản directory ACA tương ứng với mỗi cơ sở. Khóa tra lớp là chi nhánh + mã WW, đối chiếu thêm profileId và trạng thái active ở ACA. Khi thử bản sao, phải dùng directory giả khớp ID file **bản sao**, không trỏ đồng bộ master thật sang môi trường thử. Tab lịch sử đọc các bản lưu ACA của đúng lớp, không sửa lịch sử. Sale chỉ lấy số liệu lớp qua /api/admin/sale-pipeline/low-enrollment.
3. Tạo tài khoản thử GV, TA và gán họ tên qua chức năng quản trị. Admin / ACA quản lý tất cả lớp đã đồng bộ. GV / TA chỉ thấy lớp có phân công khớp họ tên (giữ dấu, chuẩn hóa Unicode, khoảng trắng và chữ hoa). Nhãn trong lớp không phụ thuộc vai trò đăng nhập hoặc cơ sở tài khoản. Leader tiếp tục xem ACA. Office, Marketing và Accountant không tự nhận quyền lớp.
4. Khi có hai tài khoản trùng tên: Admin vào **Lớp của tôi → Xử lý trùng tài khoản phân công**. Chọn tài khoản chính nếu là một người; với hai người khác nhau chỉ gán từng lớp. Liên kết từng lớp được ưu tiên hơn liên kết toàn cục. Không đủ thông tin để phân biệt hai người cùng họ tên **trong cùng một lớp** thì không gán tự động; xác minh ngoài hệ thống trước. Không đổi vai trò đăng nhập để chữa lỗi phân công.
5. Soát ACL trước khi mở: GV/TA dùng Trang chủ, Lớp của tôi, Lịch làm việc và IT Ticket; không được tải trang, iframe hay API ACA. Không cho người dùng tự sửa họ tên hoặc các cột phân công. Xác minh môi trường thử trước khi mở sidebar trên production: không có Connector thì chưa có danh sách lớp.

## 2. IT: cài trên Apps Script **mới**, không dán vào dự án cũ

Dùng tài khoản `it@wewin.edu.vn` được phép đọc master và các file đích. Connector kiểm tra đúng email này khi chạy. Tạo hai project riêng, mỗi project dùng V8, múi giờ Asia/Ho_Chi_Minh. Sao chép đủ năm file ClassWeb*.gs ở thư mục này vào **mỗi** project. Không cần web app /exec. Không thêm menu, trigger hay thư viện vào Class Profile hiện có.

Script Properties (mỗi dòng là một thuộc tính riêng, không có dấu ngoặc kép quanh giá trị):

| Tên | Giá trị |
|---|---|
| CLASS_WEB_BRANCH | NTL hoặc XVNT |
| CLASS_WEB_MASTER_ID | ID master đúng cơ sở |
| CLASS_WEB_ACTIVE_FOLDER_IDS | ID thư mục lớp Active; nhiều ID cách nhau bằng dấu phẩy |
| CLASS_WEB_ARCHIVE_FOLDER_IDS | ID Archive, không được trùng với Active |
| CLASS_WEB_API_URL | https://<host-thử>/api/internal/class-web, không có dấu / cuối; production sau duyệt: https://admin.wewin.edu.vn/api/internal/class-web |
| CLASS_WEB_SECRET | Khớp riêng với CLASS_WEB_SECRET_NTL hoặc CLASS_WEB_SECRET_XVNT ở server |
| CLASS_WEB_MODE | READ_ONLY khi cài, sau đó WRITE trên bản sao; SEND chỉ khi có phê duyệt và đã kiểm tra đích |
| CLASS_WEB_PILOT_CLASSES | Một mã WW của lớp thử; danh sách phân tách bằng dấu phẩy. Chỉ dùng ALL sau nghiệm thu |
| CLASS_WEB_LIST_SHEET | Xác nhận bảng phân công hiện hành: mặc định ClassList ở NTL, CL ở XVNT. Không dùng ClassList lịch sử của XVNT |
| CLASS_WEB_LIST_START | Dòng đầu phân công, mặc định 13 |
| CLASS_WEB_STAFF_COLUMNS | {"GV1":3,"GV2":4,"TA":[5,6]} cho C/D/E/F. TA:5 kiểu cũ vẫn hợp lệ nếu chỉ có cột E. Không khai báo trùng cột. |
| CLASS_WEB_POLICY | Tùy chọn JSON theo mã lớp, ví dụ {"WW00001":{"dailyRequired":true,"zalo":false,"classType":"LARGE"}}. Đối chiếu ngoại lệ lớp trước khi mở |
| CLASS_WEB_BRANCH_CODE | Mã ở registry ghi danh, mặc định WeWIN01 hoặc XVNT. Khác với nhãn NTL/XVNT của báo cáo |
| CLASS_WEB_ZALO_ID | Chỉ cho SEND: ID bảng trung tâm có CONTACTS, registry, hàng chờ, bảng đối chiếu lớp, log và biên nhận |
| CLASS_WEB_OFFICE_MAIL | Tùy chọn ON sau duyệt. Chỉ gửi nếu WEWIN_MINIMOCK_OFFICE_MAIL của WeWINLIB cũng bật cho lớp. Dùng địa chỉ trong mẫu thư viện. |

Không thêm CLASS_WEB_PORTAL_URL, CLASS_WEB_PORTAL_SECRET, CLASS_WEB_OFFICE_TO hoặc CLASS_WEB_ATTENDANCE_ID. Dùng cấu hình của WeWINLIB; kiểm tra kỹ môi trường của thư viện và bảng Zalo trước khi bật SEND. Không thử SEND với thư viện trỏ tới Portal thật.

Nếu chỉ muốn kiểm tra tại chỗ thay vì khởi động, chạy **classWebPreview**. Đối chiếu ít nhất một lớp NTL và một lớp XVNT, gồm vai trò thực tế, lịch, mã học viên, các ô điểm và tiêu chí nhận xét. Đổi chế độ bằng Script Properties và giới hạn server khi được duyệt; không thay trigger cũ.

## 3. Kiểm tra trước khi mở gửi

- READ_ONLY: chỉ xem. Khi phân công quá 15 phút, web từ chối truy cập. Nếu không khớp tên, mã, hồ sơ, liên kết hoặc không nhận dạng được mẫu, kiểm tra nguồn trước; không tạo lại mã.
- WRITE: chỉ thử trên file sao chép. Kiểm tra cả hai chiều, nhập đồng thời, 4.5/9 và 4,5/9, ngày có sẵn và cột trống, ô công thức, khóa sau gửi, chuyển tháng và khi đổi phân công. Không đổi cấu trúc, định dạng, xác thực dữ liệu hay quyền. Mẫu cũ từ chối phân số hoặc hết cột cần xử lý riêng. Web không bật AI; lịch điểm danh tự động và hành vi khi nhập trên Sheet vẫn thuộc hệ thống cũ.
- SEND: dùng bảng Zalo thử không có trigger gửi thật, registry hợp lệ, hồ sơ và Portal thử, email thử được phê duyệt. Soát riêng mẫu nhỏ/lớn, Tutor, ba hoặc bốn kỹ năng, các tab _Minitest_Ledger, Báo cáo cá nhân, MINITEST_REVIEW_AUDIT, hàng chờ và bảng đối chiếu phải có sẵn. Chỉ mở thật sau xác nhận chủ hệ thống. Không đổi thông tin Zalo OA của Admin Panel.
- Xác nhận bản xem trước gồm đúng danh sách; phần bị loại không ghi sang các kênh. Khi nguồn thay đổi sau xác nhận thì dừng và đối soát. Chỉ dùng **một nơi gửi cho mỗi buổi/bài**. Không có khóa xuyên hệ thống với menu cũ; không thao tác đồng thời. Không gửi lại qua Sheet khi web báo đang xử lý hoặc chưa rõ kết quả.
- Kiểm tra đường đi: Student Profile → Portal → Attendance (ngày) hoặc bảng điểm/nhật ký Office (bài) → trạng thái hàng chờ/biên nhận. QUEUED không phải SENT. Quy trình gửi chính và retry ban đêm vẫn ở bảng Zalo trung tâm. Bản phát hành lưu theo bài; Feedback trên Sheet là vùng chung, phải kiểm tra lại H/I khi đổi bài.
- Mục tiêu web lưu nháp sau 1,3 giây ngừng nhập, đồng bộ lớp đang mở 1–3 phút, danh sách khoảng 5 phút. Đo trên hai cơ sở, cả lúc cao điểm, kiểm tra thời lượng Apps Script và số lần lỗi. Không bảo đảm 1–3 phút khi quá tải.
- Dừng khẩn: đổi sang READ_ONLY rồi chạy **classWebStop** trên từng project mới, vô hiệu khóa phía server nếu cần. Chờ tác vụ đã được nhận kết thúc; thao tác đã thực hiện hoặc tin đã vào hàng chờ không bị thu hồi. Đối soát trạng thái REVIEW / UNKNOWN với log cũ, không ép gửi lại. Admin/ACA có thể bỏ nháp dừng hoặc mở khóa đính chính sau khi xác minh và nhập lý do. Không phát lại hàng chờ tự động sau gián đoạn dài hoặc đổi chế độ.

## 4. Giao thức và kiểm thử

- API đăng nhập /api/my-classes, /:id, /:id/history, /:id/status; PATCH draft, POST preview, publish, unlock và discard theo lớp. /api/admin/teaching-identities chỉ cho Admin. Mã lớp trên client không phải ID file. Các tab lịch sử chỉ đọc; không lấy thông tin liên hệ từ CONTACTS về lớp.
- POST nội bộ pilot, sync, claim, result dùng X-Class-Branch, X-Class-Time (Unix giây), X-Class-Nonce và X-Class-Signature (HMAC-SHA256 hex của branch, action, time, nonce, raw body phân tách bằng ký tự xuống dòng). Không dùng lại nonce. Không ghi raw body vào log.
- Migration class_web bổ sung bảng riêng. Cần theo dõi ClassSyncJob, ClassDelivery, ClassAuditLog và kiểm soát quyền truy cập dữ liệu. Giữ khóa, log và dữ liệu thử thực ngoài repo.
- Kiểm thử: npm run typecheck, npm run lint, npm run test:session; node --import tsx --test docs/class-web/test.ts docs/class-web/test-readonly.ts docs/sale-pipeline/test-low-enrollment.ts docs/academic/test-academic.ts. Bài docs/class-web/test-db.ts chỉ sử dụng DB thử mới, rỗng, đã migrate, localhost cổng 56671, user classweb. Không chạy npm run build với URL production chỉ để kiểm tra vì có bước migrate deploy.
