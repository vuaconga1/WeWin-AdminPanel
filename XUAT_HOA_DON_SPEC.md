# Đặc tả nghiệp vụ: Xuất hóa đơn các khóa học tại WeWIN

Tài liệu bàn giao để **người khác đọc và hiểu nghiệp vụ**, rồi dựng lại trang này trên
`https://admin.wewin.edu.vn`.

Mô tả đúng bản đang chạy tại:

- Production: `https://dailytalk.wewin.edu.vn/xuat-hoa-don`
- URL cũ (vẫn chuyển hướng 301): `https://dailytalk.wewin.edu.vn/dang-ky-goi-dailytalk`

> Đây **không phải** phần mềm xuất hóa đơn điện tử của cơ quan thuế. Trang chỉ **thu thập yêu cầu** của phụ huynh / học viên, rồi **gửi email cho văn phòng**. Nhân viên WeWIN xuất hóa đơn thủ công sau đó.

Ngày đối chiếu code: 2026-12-23. Nếu tài liệu lệch code, **code thắng**.

---

## 1. Tóm tắt cho người không đọc code

| Câu hỏi | Câu trả lời hiện tại |
| --- | --- |
| Trang này để làm gì? | Phụ huynh / học viên điền thông tin để WeWIN **xuất hóa đơn** cho một khóa học (học phí, lớp, chi nhánh…). |
| Ai dùng? | Công chúng. **Không cần đăng nhập**, không cần tài khoản DailyTalk. |
| Ai gắn link tới trang? | Website `wewin.edu.vn` (và link cũ `/dang-ky-goi-dailytalk`). |
| Giao diện | Một form kiểu Google Forms: nền tím nhạt, thẻ trắng, mỗi câu một thẻ. |
| Sau khi bấm Gửi | Hệ thống kiểm tra dữ liệu, rồi **gửi email** tới hộp thư văn phòng. Người điền thấy màn hình cảm ơn. |
| Lưu vào database? | **Không lưu đơn đăng ký.** Chỉ gửi mail. Tra cứu mã số thuế thì có cache. |
| Văn phòng làm gì tiếp? | Đọc mail, liên hệ số điện thoại hoặc email trên đơn, xuất hóa đơn, gửi lại cho khách. |
| Có liên quan thanh toán DailyTalk? | **Không.** Đó là luồng khác (mục 12). |

Luồng một câu:

```
Khách mở form công khai
  → điền thông tin khóa học + thông tin xuất hóa đơn
  → (nếu nhập MST công ty) hệ thống gợi ý tên công ty + địa chỉ
  → bấm Gửi
  → server kiểm tra lại toàn bộ
  → gửi email cho backoffice
  → khách thấy "Đã ghi nhận"
  → văn phòng xuất hóa đơn thủ công
```

---

## 2. Mục tiêu nghiệp vụ

WeWIN cần một chỗ **công khai, đơn giản**, để người đã học (hoặc phụ huynh) yêu cầu xuất hóa đơn **mà không phải vào app học**.

Trang phải:

1. Thu đủ thông tin để kế toán xuất được hóa đơn: người nhận, CCCD **hoặc** MST, địa chỉ, SĐT, email nhận hóa đơn.
2. Thu ngữ cảnh khóa học: tên học viên, lớp, chi nhánh, nội dung cần xuất.
3. Giảm sai sót: MST công ty thì tự điền tên + địa chỉ; email hay gõ nhầm thì chặn và gợi ý.
4. Đưa đơn tới đúng người xử lý (văn phòng), kèm `Reply-To` là email khách để nhân viên trả lời thẳng.
5. Chống spam cơ bản vì form không đăng nhập.

Trang **không**:

- Tạo hóa đơn điện tử, kết nối phần mềm thuế, hay gửi hóa đơn cho khách.
- Thu tiền, tạo đơn hàng, kích hoạt gói học.
- Hiện danh sách đơn cho staff trong DailyTalk (staff chỉ nhận email).
- Gắn đơn với tài khoản học viên DailyTalk.

---

## 3. Hai luồng hóa đơn — đừng gộp nhầm khi chuyển sang Admin Panel

Trên DailyTalk hiện có **hai** nghiệp vụ hóa đơn. Khi chuyển `/xuat-hoa-don` sang `admin.wewin.edu.vn`, chỉ chuyển **luồng A**.

| | **A. Form công khai** (tài liệu này) | **B. Hóa đơn lúc thanh toán DailyTalk** |
| --- | --- | --- |
| URL | `/xuat-hoa-don` | `/payment`, `/onboarding` (khi `PAYMENT_ENABLED`) |
| Ai điền | Phụ huynh / học viên bất kỳ khóa WeWIN | Học viên DailyTalk đang mua gói |
| Đăng nhập | Không | Có |
| Ngữ cảnh khóa học | Có: tên HV, lớp, chi nhánh, nội dung HĐ | Không; gắn với đơn `WWP…`, gói, số tiền |
| Lưu DB | Không lưu đơn | Lưu trên `Payment.invoice` |
| Khi nào văn phòng nhận mail | Ngay khi khách bấm Gửi | Khi thanh toán được **xác nhận** (`PAID`) |
| Staff xem lại trên DailyTalk | Không | Tab admin `Hóa đơn thanh toán` |
| Gửi lại mail | Không có nút; khách gửi lại form | Staff bấm gửi lại |

Luồng B **ở lại DailyTalk**. Admin Panel hiện chỉ iframe / SSO DailyTalk; không thay thế form công khai này.

---

## 4. Trang công khai — những gì khách thấy

### 4.1 Đầu trang

- Tiêu đề: **Xuất hóa đơn các khóa học tại WeWIN**
- Mô tả: *Điền thông tin xuất hóa đơn bên dưới, WeWIN sẽ liên hệ để xuất hóa đơn và gửi đến bạn.*
- Dòng đỏ: `* Biểu thị câu hỏi bắt buộc`
- Chân trang: `WeWIN Education · backoffice@wewin.edu.vn`
- Không có menu DailyTalk, không bắt đăng nhập.

### 4.2 Thứ tự câu hỏi trên form

Mỗi câu là một thẻ. Placeholder chung: *Câu trả lời của bạn*.

| # | Nhãn trên UI | Bắt buộc | Ghi chú nghiệp vụ |
| --- | --- | --- | --- |
| 1 | Tên hóa đơn | Không | Tên gọi / ghi chú nội bộ cho hóa đơn. Tối đa 200 ký tự. |
| 2 | Tên học viên | Có | Tối đa 100. |
| 3 | Lớp học | Có | Tối đa 100. Ô chữ tự do, **không** chọn từ danh sách lớp. |
| 4 | Chi nhánh | Có | Tối đa 100. Ô chữ tự do, **không** chọn từ danh sách chi nhánh. |
| 5 | Nội dung cần xuất hóa đơn | Có | Gợi ý: *Mô tả khoản cần xuất hóa đơn (học phí, khóa học, …)*. Tối đa 500. |
| 6 | Họ và tên người nhận hóa đơn | Có | Người đứng tên trên hóa đơn (có thể khác tên học viên). |
| 7 | Căn cước công dân | Một trong hai | Cá nhân. Đúng 12 chữ số. UI ghi *(chọn 1 trong 2)*. |
| 8 | Mã số thuế | Một trong hai | Công ty (hoặc MST 12 số). UI ghi *(chọn 1 trong 2)*. |
| 9 | Tên công ty | Không | Thường tự điền khi tra được MST. Vẫn sửa tay được. |
| 10 | Địa chỉ | Có | Gợi ý: số nhà, đường, phường/xã, tỉnh/thành. |
| 11 | Số điện thoại | Có | Di động VN, ví dụ `0901234567`. |
| 12 | Email nhận hóa đơn | Có | Hóa đơn / liên hệ gửi về đây. |

Nút: **Gửi** · **Xóa hết câu trả lời**.

### 4.3 Quy tắc CCCD / MST (rất quan trọng)

Kế toán chỉ cần **một** định danh:

- Cá nhân → nhập **CCCD**.
- Công ty → nhập **Mã số thuế**.

Hệ thống:

- Bắt buộc đúng **một** trong hai. Thiếu cả hai → lỗi trên cả hai ô: *Nhập Căn cước công dân hoặc Mã số thuế (chỉ một trong hai).*
- Nhập cả hai → lỗi: *Chỉ nhập Căn cước công dân hoặc Mã số thuế, không nhập cả hai.*
- Trên form, gõ ô này thì **xóa ô kia** ngay (không để khách kẹt vì đã điền cả hai).
- Hai ô này **không** gắn dấu `*` riêng; chỉ có chú thích *(chọn 1 trong 2)*.

### 4.4 Tra cứu mã số thuế (chỉ hỗ trợ, không bắt buộc thành công)

Khi khách nhập MST **công ty** (10 số, hoặc 10 số + `-` + 3 số chi nhánh):

1. Đợi ~0,7 giây sau lần gõ cuối.
2. Gọi API tra cứu.
3. Nếu tìm thấy: tự điền **Tên công ty** và **Địa chỉ**, nhưng chỉ khi ô đó đang trống hoặc đang là giá trị vừa tự điền trước đó. Khách đã sửa tay thì **không ghi đè**.
4. Hiện một trong các thông báo:
   - Thành công, công ty đang hoạt động: *Đã điền tên công ty và địa chỉ từ dữ liệu tra cứu. Bạn có thể sửa lại nếu cần.*
   - Tạm ngừng: *Công ty đang tạm ngừng hoạt động — vui lòng kiểm tra lại trước khi xuất hóa đơn.*
   - Giải thể: *Công ty đã giải thể — không thể xuất hóa đơn theo mã số thuế này.*
   - Trạng thái khác: *Trạng thái công ty: …. Vui lòng kiểm tra lại trước khi xuất hóa đơn.*
   - Không thấy MST: *Không tìm thấy công ty với mã số thuế này. Vui lòng nhập tên công ty và địa chỉ thủ công.*
   - Tra cứu lỗi: *Chưa tra được thông tin công ty. Vui lòng nhập tên công ty và địa chỉ thủ công.*

Quy tắc nghiệp vụ:

- Tra cứu **chỉ gợi ý**. Khách vẫn gửi form được nếu API chết, chưa cấu hình key, hoặc MST không có trên hệ thống tra cứu.
- Cảnh báo tạm ngừng / giải thể **không chặn** nút Gửi. Văn phòng tự quyết khi xuất hóa đơn.
- MST **12 số** được chấp nhận như MST cá nhân / định danh, nhưng **không** gọi tra cứu công ty.
- Tên công ty vẫn **không bắt buộc** sau khi có MST; thực tế form hay đã được tự điền.

Nguồn dữ liệu hiện tại: [doanhnghiep.vn](https://doanhnghiep.vn) (gói free: khoảng 500 doanh nghiệp khác nhau / tháng, 30 lượt / phút). Kết quả cache 90 ngày theo MST.

### 4.5 Sau khi gửi thành công

Thẻ cảm ơn:

- **Đã ghi nhận thông tin xuất hóa đơn**
- *Cảm ơn bạn. WeWIN sẽ liên hệ qua số điện thoại hoặc email bạn đã cung cấp để xuất hóa đơn và gửi đến bạn.*
- Link **Gửi phản hồi khác** → xóa form, điền đơn mới.

Khách **không** nhận email xác nhận tự động. Chỉ văn phòng nhận mail.

### 4.6 Khi gửi lỗi

- Sai dữ liệu: viền đỏ từng thẻ, thông báo *Vui lòng kiểm tra lại các trường được đánh dấu.*, cuộn tới ô lỗi đầu tiên.
- Bấm quá nhanh: *Bạn thao tác quá nhanh. Thử lại sau một phút.*
- Mail văn phòng gửi thất bại: *Chưa gửi được đăng ký. Vui lòng thử lại sau ít phút hoặc liên hệ WeWIN.* (HTTP 503). Đơn **không** được coi là đã nhận, vì không có chỗ lưu dự phòng.

---

## 5. Quy tắc kiểm tra dữ liệu (bắt buộc giữ khi làm lại)

Client kiểm tra để báo lỗi ngay. **Server kiểm tra lại toàn bộ** trước khi gửi mail. Không tin dữ liệu trình duyệt.

Chuẩn hóa chung: bỏ khoảng trắng đầu/cuối, gom nhiều khoảng trắng thành một.

### 5.1 Phần khóa học

| Trường | Bắt buộc | Luật |
| --- | --- | --- |
| Tên hóa đơn | Không | ≤ 200 ký tự. Để trống thì email ghi `—`. |
| Tên học viên | Có | Không rỗng, ≤ 100. |
| Lớp học | Có | Không rỗng, ≤ 100. |
| Chi nhánh | Có | Không rỗng, ≤ 100. |
| Nội dung cần xuất hóa đơn | Có | Không rỗng, ≤ 500. |

### 5.2 Phần xuất hóa đơn

| Trường | Luật | Thông báo lỗi (đúng câu đang dùng) |
| --- | --- | --- |
| Họ và tên người nhận hóa đơn | ≤ 100. Ít nhất **2 từ**. Chỉ chữ cái (có dấu), khoảng trắng, `.` `'` `-`. | *Nhập đầy đủ họ và tên (chỉ gồm chữ cái).* |
| CCCD | Đúng 12 chữ số. Bỏ khoảng trắng khi kiểm. | *Căn cước công dân gồm đúng 12 chữ số.* |
| Mã số thuế | `10 số` hoặc `10 số-3 số` hoặc `12 số`. | *Mã số thuế gồm 10 số (hoặc 10 số-3 số chi nhánh, hoặc 12 số).* |
| CCCD và MST | Đúng một trong hai. | Xem mục 4.3. |
| Tên công ty | Không bắt buộc. ≤ 200. | *Tối đa 200 ký tự.* |
| Địa chỉ | Bắt buộc. ≥ 10 và ≤ 250 ký tự. | *Nhập địa chỉ đầy đủ (số nhà, đường, phường/xã, tỉnh/thành).* |
| Số điện thoại | Di động VN. Chấp nhận `0xxxxxxxxx`, `84…`, `+84…`, có thể có khoảng trắng / `.` `()` `-`. Đầu số sau mã quốc gia phải là 3, 5, 7, 8 hoặc 9. Số cố định `02…` bị từ chối. Lưu dạng `0xxxxxxxxx`. | *Số điện thoại di động không hợp lệ (ví dụ 0901234567).* |
| Email | Chữ thường, ≤ 200, đúng dạng `local@domain`. Bắt lỗi gõ nhầm domain phổ biến. | *Email không hợp lệ.* hoặc *Email có thể bị gõ sai. Ý bạn là …@gmail.com?* |

Domain email bị coi là gõ nhầm (gợi ý sửa, không tự sửa):

- Gmail: `gmai.com`, `gmial.com`, `gmail.co`, `gmail.con`, `gmal.com`, `gamil.com`, `gnail.com`
- Yahoo: `yahooo.com`, `yaho.com`
- Hotmail: `hotmial.com`, `hotmai.com`
- Outlook: `outlok.com`

Ô trống bắt buộc: *Vui lòng nhập thông tin này.*  
Quá dài: *Tối đa N ký tự.*

---

## 6. Việc xảy ra phía server khi khách bấm Gửi

Thứ tự hiện tại:

1. Giới hạn theo IP: tối đa **5 lần gửi / phút**.
2. Đọc JSON form.
3. **Bẫy bot (honeypot):** form có ô ẩn tên `website`. Người thật không thấy. Nếu ô này có chữ → server trả `{ ok: true }` như thành công, **không gửi mail**. Bot tưởng đã xong, không thử lại.
4. Kiểm tra toàn bộ trường (mục 5). Sai → HTTP 400, body `{ error, fields }` để UI tô từng ô.
5. Gửi email văn phòng. Thành công → `{ ok: true }`. Thất bại hoặc đang dry-run (chưa cấu hình gửi mail) → 503, khách được bảo thử lại.
6. **Không ghi đơn vào database.**

Hệ quả vận hành cần biết khi chuyển nhà:

- Mail vào hộp thư là **bản ghi duy nhất** của đơn.
- Mail lỗi = đơn mất, trừ khi khách gửi lại.
- Không có màn hình staff “danh sách yêu cầu xuất hóa đơn công khai”.
- Không có trạng thái Đã xử lý / Đã xuất / Hủy.

Nếu Admin Panel muốn theo dõi đơn, đó là **tính năng mới**, không có trên bản hiện tại.

---

## 7. Email gửi văn phòng

### 7.1 Người nhận

Mặc định gửi **một email** tới cả hai hộp:

1. `INVOICE_NOTIFY_EMAIL`, không cấu hình thì `backoffice@wewin.edu.vn`
2. `zztinszzu@gmail.com`

Ghi đè bằng `REGISTRATION_NOTIFY_EMAIL` (nhiều địa chỉ, cách nhau bởi dấu phẩy).

`Reply-To` = email nhận hóa đơn của khách, để nhân viên bấm Trả lời là tới khách.

### 7.2 Tiêu đề và nội dung

- Tiêu đề: `[WeWIN] Xuất hóa đơn · {Họ và tên người nhận hóa đơn}`
- Dòng mở đầu bản text: `Xuất hóa đơn các khóa học tại WeWIN mới (từ wewin.edu.vn):`

Các dòng trong mail, đúng thứ tự:

1. Tên hóa đơn  
2. Tên học viên  
3. Lớp học  
4. Chi nhánh  
5. Nội dung cần xuất hóa đơn  
6. Họ và tên người nhận hóa đơn  
7. Căn cước công dân  
8. Mã số thuế  
9. Tên công ty  
10. Địa chỉ  
11. Số điện thoại  
12. Email nhận hóa đơn  
13. Gửi lúc — giờ Việt Nam, dạng `HH:MM DD/MM/YYYY`

Ô trống in `—`.

### 7.3 Điều kiện gửi được mail

DailyTalk gửi qua Resend. Cần `RESEND_API_KEY` và `EMAIL_FROM`. Thiếu thì chế độ dry-run (chỉ ghi log) và form công khai **báo lỗi cho khách**, vì `ok` không thành công.

Khi làm trên Admin Panel: phải có kênh gửi mail thật tới cùng các hộp thư trên, nếu không nghiệp vụ văn phòng bị đứt.

---

## 8. API hiện tại (để đội Admin Panel gọi hoặc viết lại tương đương)

Cả hai endpoint đều **public**, không cookie đăng nhập.

### 8.1 `POST /api/public/register`

Body JSON, ví dụ:

```json
{
  "invoiceName": "",
  "studentName": "Nguyễn Văn An",
  "className": "IELTS 01",
  "branch": "Quận 1",
  "invoiceContent": "Học phí khóa IELTS tháng 12",
  "fullName": "Nguyễn Văn Bình",
  "idNumber": "001099012345",
  "taxCode": "",
  "company": "",
  "address": "12 Nguyễn Huệ, phường Bến Nghé, TP.HCM",
  "phone": "0901234567",
  "email": "binh@example.com",
  "website": ""
}
```

(`idNumber` **hoặc** `taxCode`, không cả hai.)

| Kết quả | HTTP | Ý nghĩa |
| --- | --- | --- |
| `{ "ok": true }` | 200 | Đã gửi mail, hoặc honeypot giả thành công |
| `{ "error": "…", "fields": { "email": { "code": "EMAIL_TYPO", "message": "…" } } }` | 400 | Sai dữ liệu |
| `{ "error": "Bạn thao tác quá nhanh. Thử lại sau một phút." }` | 429 | Quá 5 lần / phút / IP |
| `{ "error": "Chưa gửi được đăng ký. …" }` | 503 | Không gửi được mail văn phòng |

POST bị kiểm tra cùng origin (`Origin` phải trùng host trang). Form đặt trên domain khác mà gọi API DailyTalk sẽ bị 403, trừ khi Admin Panel tự host API.

### 8.2 `GET /api/public/tax-lookup?taxCode=0101248141`

- Tối đa **20 lần / phút / IP**.
- Luôn HTTP 200. Không tìm thấy cũng không phải lỗi form.

Tìm thấy:

```json
{
  "found": true,
  "taxCode": "0101248141",
  "company": "TÊN CÔNG TY",
  "address": "ĐỊA CHỈ",
  "status": "active",
  "source": "cache"
}
```

`source` = `cache` hoặc `provider`. `status` có thể `null`.

Không thấy:

```json
{ "found": false, "taxCode": "…", "reason": "not_found" }
```

`reason`: `invalid` | `not_configured` | `not_found` | `unavailable`.

Key `DOANHNGHIEP_API_KEY` chỉ nằm trên server, không đưa ra trình duyệt.

---

## 9. Chống lạm dụng (mức hiện tại)

| Biện pháp | Chi tiết |
| --- | --- |
| Không đăng nhập | Cố ý: phụ huynh từ `wewin.edu.vn` vào thẳng. |
| Honeypot `website` | Ô ẩn; bot điền thì bỏ qua, giả thành công. |
| Giới hạn gửi form | 5 / phút / IP. |
| Giới hạn tra MST | 20 / phút / IP. |
| Cùng origin | POST từ site khác bị từ chối. |
| Giới hạn độ dài | Mọi ô có max length. |
| Cache MST | Giảm gọi nhà cung cấp, tránh hết quota. |

Giới hạn IP đang là bộ nhớ từng process (best-effort). Khi làm lại nên giữ ít nhất mức tương đương.

Dữ liệu form gồm CCCD, MST, SĐT, email, địa chỉ — là dữ liệu cá nhân. Hiện chỉ đi trong email nội bộ, không hiện lại trên web, không log công khai.

---

## 10. Những gì cố ý chưa làm (đừng hiểu nhầm là đã có)

- Không xuất hóa đơn điện tử thật.
- Không lưu lịch sử đơn trên DailyTalk.
- Không gửi email xác nhận cho khách.
- Không có dropdown lớp / chi nhánh / khóa học.
- Không kiểm tra học viên / lớp có tồn tại trong hệ thống WeWIN hay không. Mọi ô khóa học là chữ tự do.
- Không bắt buộc tên công ty khi đã nhập MST.
- Không chặn gửi khi công ty giải thể / tạm ngừng.
- Không gắn với SePay, QR, hay gói DailyTalk.
- Tab admin DailyTalk **Hóa đơn thanh toán** không liệt kê các đơn từ `/xuat-hoa-don`.

---

## 11. Chuyển trang sang `admin.wewin.edu.vn` — việc cần chốt nghiệp vụ

Mục tiêu bạn nêu: chuyển trang này sang web Admin Panel. Dưới đây là checklist để đội nhận việc không làm đứt luồng văn phòng.

### 11.1 Giữ nguyên trải nghiệm khách

- [ ] Trang mới vẫn **công khai**, không bắt đăng nhập staff.
- [ ] Giữ đủ 12 câu hỏi, đúng nhãn tiếng Việt, đúng luật bắt buộc / chọn 1 trong 2.
- [ ] Giữ tra cứu MST + tự điền, cho sửa tay.
- [ ] Giữ màn hình cảm ơn và “Gửi phản hồi khác”.
- [ ] Mobile dùng được (form một cột, chữ dài không tràn ngang).
- [ ] UI có thể đổi skin Admin Panel; **nội dung câu hỏi và luật thì giữ**.

### 11.2 Giữ đường vào cũ

Hiện `wewin.edu.vn` đang trỏ (trực tiếp hoặc gián tiếp) về DailyTalk. Khi cắt sang Admin Panel:

- [ ] Chọn URL công khai mới, ví dụ `https://admin.wewin.edu.vn/xuat-hoa-don` (tên path do đội Admin chốt).
- [ ] Đổi link trên `wewin.edu.vn` sang URL mới.
- [ ] Giữ chuyển hướng từ:
  - `https://dailytalk.wewin.edu.vn/xuat-hoa-don`
  - `https://dailytalk.wewin.edu.vn/dang-ky-goi-dailytalk`
- [ ] Quyết định DailyTalk còn phục vụ form trong thời gian chuyển tiếp hay chuyển 301 ngay.

### 11.3 Giữ việc văn phòng vẫn nhận đơn

- [ ] Mail vẫn tới `backoffice@wewin.edu.vn` (và các hộp đang nhận, nếu còn dùng).
- [ ] `Reply-To` vẫn là email khách.
- [ ] Tiêu đề / các dòng mail đủ để kế toán xuất hóa đơn mà không phải hỏi lại.
- [ ] Nếu mail lỗi, khách phải biết gửi chưa thành công.

### 11.4 Tra cứu MST

- [ ] Admin Panel cần API key doanhnghiep.vn (hoặc nhà cung cấp tương đương).
- [ ] Key không để trên frontend.
- [ ] Nên cache theo MST để không đốt quota free.
- [ ] Tra cứu chết thì form vẫn gửi được.

DailyTalk đang cache trong bảng `TaxLookupCache`. Admin Panel có thể cache riêng; không bắt buộc dùng chung DB DailyTalk.

### 11.5 Việc nên cân nhắc thêm (không có trên bản hiện tại)

Chỉ làm nếu văn phòng yêu cầu:

- Lưu đơn vào DB + màn hình staff xử lý (mới, đã xuất, hủy).
- Email xác nhận cho khách.
- Dropdown chi nhánh / khóa học.
- Chặn MST công ty đã giải thể.
- Xuất file Excel cho kế toán.

### 11.6 Việc DailyTalk phải làm sau khi cắt xong

Khi form đã chạy ổn trên Admin Panel:

1. Đổi `/xuat-hoa-don` và `/dang-ky-goi-dailytalk` trên DailyTalk thành chuyển hướng sang URL Admin.
2. Có thể gỡ form + `/api/public/register` trên DailyTalk. **Giữ** luồng hóa đơn lúc thanh toán (`/payment`, `/api/payment/invoice`, tab admin hóa đơn) — đó là nghiệp vụ DailyTalk.
3. `/api/public/tax-lookup` chỉ phục vụ form công khai; `/api/payment/tax-lookup` vẫn cần cho checkout DailyTalk.

---

## 12. File nguồn trên DailyTalk (để đối chiếu khi làm lại)

| Việc | File |
| --- | --- |
| Trang công khai | `src/app/xuat-hoa-don/page.tsx` |
| Form UI | `src/components/register/register-form.tsx` |
| Luật form công khai | `src/domain/registration.ts` |
| Luật CCCD / MST / SĐT / email (dùng chung với checkout) | `src/domain/invoice.ts` |
| Gửi mail văn phòng | `src/server/registration.ts` |
| API gửi đơn | `src/app/api/public/register/route.ts` |
| API tra MST công khai | `src/app/api/public/tax-lookup/route.ts` |
| Gọi doanhnghiep.vn + cache | `src/server/tax-lookup.ts` |
| Chuyển hướng URL cũ | `next.config.ts` (`/dang-ky-goi-dailytalk` → `/xuat-hoa-don`) |
| Biến môi trường | `.env.example`: `REGISTRATION_NOTIFY_EMAIL`, `INVOICE_NOTIFY_EMAIL`, `DOANHNGHIEP_API_KEY`, `RESEND_API_KEY`, `EMAIL_FROM` |

Không copy nguyên checkout DailyTalk sang Admin Panel. Checkout còn gắn đơn thanh toán, QR, SePay — không thuộc trang này.

---

## 13. Kịch bản chấp nhận (để bên nhận việc tự kiểm)

1. Mở URL công khai khi **chưa đăng nhập** → thấy form, không bị đẩy về trang login.
2. Bỏ trống Tên học viên → không gửi, báo đúng ô đó.
3. Chỉ nhập CCCD hợp lệ, để trống MST → gửi được (các ô khác đủ).
4. Chỉ nhập MST công ty hợp lệ, để trống CCCD → gửi được.
5. Nhập cả CCCD và MST → bị chặn.
6. Không nhập cả hai → bị chặn.
7. MST công ty thật → tên công ty + địa chỉ tự điền; sửa tay rồi đổi MST khác thì không mất chữ đã sửa nếu logic chống ghi đè được giữ; tối thiểu: khách sửa được trước khi gửi.
8. Tắt / sai API tra cứu → vẫn nhập tay và gửi được.
9. Email `abc@gmai.com` → bị chặn, gợi ý `gmail.com`.
10. SĐT `0212345678` hoặc `123` → bị chặn; `0901234567` / `+84 901 234 567` → nhận, chuẩn hóa `0901234567`.
11. Họ tên một từ (`An`) → bị chặn.
12. Gửi hợp lệ → văn phòng nhận mail đủ 13 dòng, `Reply-To` là email khách; khách thấy trang cảm ơn.
13. Bấm Gửi liên tục > 5 lần / phút → bị nhắc thử lại sau.
14. Điền honeypot (chỉ khi test kỹ thuật) → không có mail mới.
15. Link cũ `/dang-ky-goi-dailytalk` vẫn tới được form (trên DailyTalk hoặc trên URL mới sau khi cắt).

---

## 14. Liên hệ nghiệp vụ trên form hiện tại

- Hộp thư văn phòng in trên trang: `backoffice@wewin.edu.vn`
- Tên trang / mail: **Xuất hóa đơn các khóa học tại WeWIN**
- Form từng tên là “Đăng ký gói học DailyTalk”; đã đổi thành form xuất hóa đơn dùng chung cho các khóa WeWIN, không còn chọn gói DailyTalk.
