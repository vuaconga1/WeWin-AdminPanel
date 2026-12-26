# WeWIN Admin Panel — Frontend Design Guide

Quản lý công việc `/wework`: Công việc của tôi có tab Giao cho tôi / Tôi giao đi / Đang theo dõi / Trong dự án được xem. Kanban cột theo nhóm công việc. Một việc một người nhận; giao nhiều người tạo nhiều việc. Token WeWIN, light-only.

Workspace Công việc: form dùng checkbox nhiều phòng ban nhận việc, không có trường chọn trạng thái. Thẻ Kanban hiển thị ngày bắt đầu, ngày/giờ kết thúc và nút báo hoàn thành; các cột là Chưa bắt đầu, Đang thực hiện, Trễ deadline, Hoàn thành. Công việc đã báo hoàn thành hiện nhãn chờ admin xác nhận và chỉ admin có nút duyệt; mọi thao tác hoàn thành có bước xác nhận rõ phạm vi toàn bộ người được giao.

Tài liệu này mô tả phong cách giao diện hiện tại của **WeWIN Admin Panel** để designer / frontend giữ layout, màu sắc và cảm giác thương hiệu đồng nhất khi làm màn mới hoặc sản phẩm anh em trong hệ WeWIN.

Nguồn chân lý trong code: `src/app/globals.css`, `src/components/admin-shell.tsx`, `src/components/hub-home.tsx`, `src/components/login-form.tsx`.

---

## 1. Tính cách thương hiệu

| Thuộc tính | Mô tả |
|---|---|
| **Tone** | Giáo dục uy tín, admin chuyên nghiệp, không “startup neon” |
| **Palette cảm xúc** | Navy đậm (uy tín) + vàng gold (WeWIN) + nền sáng lạnh |
| **Không khí** | Glass nhẹ trên sidebar, gradient nền tinh tế, hero navy đậm |
| **Tránh** | Purple-on-white mặc định AI, cream/terracotta, dark mode toàn app, glow mạnh, pill cluster dày |

**Brand signal bắt buộc trên header:** dòng nhỏ `WeWIN Education` (gold, uppercase tracking rộng) + tên sản phẩm bên dưới (trắng).

---

## 2. Màu sắc (Design tokens)

Dùng đúng token CSS / Tailwind dưới đây. Không invent màu brand mới nếu chưa thống nhất.

### Brand & surface

| Token | Hex / giá trị | Vai trò |
|---|---|---|
| `--wewin-navy` | `#0d1b3e` | Primary: header, CTA, tab active, text brand |
| `--wewin-navy-hover` | `#0a1530` | Hover của navy |
| `--wewin-gold` | `#d4af37` | Accent brand (eyebrow, icon nhấn) |
| `--wewin-gold-soft` | `#e8d48b` | Gold nhạt trên nền tối (hero eyebrow) |
| `--wewin-bg` | `#f3f5f8` | Nền app (đi cùng gradient body) |
| `--wewin-white` | `#ffffff` | Card / panel |
| `--wewin-border` | `#e5e7eb` | Viền panel, divider |
| `--wewin-accent-blue` | `#2d74da` | Focus ring / accent phụ |
| `--wewin-accent-blue-bg` | `#e6f0ff` | Nền icon tile nhỏ |
| Foreground | `#18181b` | Text chính |

### Tailwind classes tương ứng

`bg-wewin-navy`, `text-wewin-navy`, `bg-wewin-gold`, `text-wewin-gold`, `border-wewin-border`, `bg-wewin-accent-blue-bg`, …

### Semantic (trạng thái — không phải brand)

| Mục đích | Pattern |
|---|---|
| Success / điểm số | `text-emerald-800`, avatar `bg-emerald-50` |
| Warning / fallback data | `border-amber-200 bg-amber-50 text-amber-900` |
| Error | `border-rose-200 bg-rose-50 text-rose-800` |
| Badge NTL | `bg-sky-50 text-sky-800` |
| Badge XVNT | `bg-violet-50 text-violet-800` |
| Badge Admin (role) | `bg-violet-100 text-violet-700` |
| Mute text | `text-zinc-500` / `text-zinc-600` |
| Hover row | `hover:bg-zinc-50/80` |

### Nền trang (body)

Không flat một màu. Dùng stack gradient:

1. Radial gold mềm góc trên-trái (~12% opacity)
2. Radial accent-blue mềm góc trên-phải
3. Linear `160deg`: `#e8eefc` → `--wewin-bg` → `#eef1f7`

### Sidebar surface

Glass: trắng/xanh nhạt + `backdrop-filter: blur(16px) saturate(1.4)`, viền phải trắng mờ, shadow nhẹ navy.

### Nav item active

Gradient ngang navy → navy mid → gold (`#0a1530` → `#1a2b55` → `#b8902f`), chữ trắng, shadow nhẹ. Shape: **pill** (`rounded-full`).

---

## 3. Typography

| Mục | Quy ước |
|---|---|
| **Font** | Be Vietnam Pro (variable `--font-manrope` trong code) |
| **Weights** | 400 / 500 / 600 / 700 |
| **Body** | `text-sm` mặc định cho UI mật độ admin |
| **Page title (hero)** | `text-2xl sm:text-3xl font-bold tracking-tight` |
| **Section title** | `text-lg` hoặc `text-base font-bold text-zinc-900` |
| **Eyebrow / brand micro** | `text-[11px]` hoặc `text-xs`, `font-bold uppercase`, `tracking-[0.18em]`–`[0.2em]`, màu gold |
| **Nav section label** | `text-[10px] font-bold uppercase tracking-[0.16em] text-zinc-400` |
| **Table header** | `text-[10px] font-bold uppercase tracking-wide text-zinc-500` |
| **Số liệu** | `tabular-nums`, `text-2xl font-bold` trên stat card |

Luôn hỗ trợ tiếng Việt (font đã load subset `vietnamese`).

---

## 4. Layout khung app

### Cấu trúc tổng

```
┌─────────────────────────────────────────────┐
│  Header sticky — navy, h-16 (4rem)          │
├──────────┬──────────────────────────────────┤
│ Sidebar  │  Main                            │
│ 260px    │  px-4/6 py-5/7                   │
│ (68px    │  max-w-[1400px] mx-auto          │
│ collapse)│  children                        │
└──────────┴──────────────────────────────────┘
```

| Vùng | Spec |
|---|---|
| **Header** | Sticky top, `z-40`, `bg-wewin-navy`, border-b `white/10`, text trắng |
| **Sidebar** | Từ `lg`, thanh bên cố định dưới header, rộng `260px` hoặc `68px` khi thu gọn. Trình duyệt ghi nhớ lựa chọn. |
| **Mobile nav** | Drawer trái `max 280px` + overlay `navy/40` |
| **Main** | `flex-1`, content `max-w-[1400px]` |
| **Login** | Không shell; card giữa màn `max-w-lg`, `min-h-screen` center |
| **Xuất hóa đơn** | `/xuat-hoa-don` công khai, không shell; form một cột `max-w-[640px]`, thẻ trắng, CTA navy |

### Header nội dung (trái → phải)

1. Nút thu gọn hoặc mở rộng thanh bên trên desktop, nút mở menu trên mobile
2. Logo WeWIN, ẩn trên màn hình hẹp khi cần dành chỗ cho các tab Zalo
3. Chip `WeWIN Admin` (border `white/15`, bg `white/5`) — ẩn mobile nhỏ
4. Locale label (vd. `VI`)
5. Logout: border `white/20`, hover `white/10`

### Sidebar nội dung (trên → dưới)

Tên người dùng trong bảng Tài khoản là liên kết đến trang Phân quyền. Bảng checkbox Xem, Tạo, Sửa, Xóa theo trang và tab, có trạng thái chọn một phần, số mục đã chọn, nhãn Cấp thêm và biểu tượng khóa. Chọn Xem trước quyền ghi, dấu — chỉ thao tác không áp dụng. Mọi vai trò có nút tạo dự án/công việc khi quyền Tạo được bật, không phụ thuộc trưởng nhóm. Nút Mặc định theo vai trò chỉ thay đổi bản nháp. Cần bấm Lưu phân quyền để áp dụng. Sidebar và tab lấy quyền hiệu lực từ máy chủ. Ẩn nhóm trống và chuyển tab bị khóa về tab được phép đầu tiên.

Với `TEACHER` / `TA`, nav mặc định chỉ gồm **Tổng quan → Lớp của tôi → Lịch làm việc → Workspace → IT Tickets**
(cả desktop và mobile). Tổng quan là dashboard `/?tab=placement` (Chat History nằm ở trang Chat `/zalo?tab=history`, thẻ nền tảng không link); Workspace có Dự án và Công việc theo mặc định, thông báo việc được giao cần quyền Công việc của tôi. Đổi mật khẩu, ảnh đại diện và
đăng xuất vẫn dùng chung shell.

1. Avatar initials (circle navy) + tên + badge `Admin`
2. Box status tài khoản (compact ẩn khi collapse)
3. Nav: Home → section label “Sản phẩm” → product links

---

## 5. Spacing, radius, elevation

| Token ý niệm | Giá trị thường dùng |
|---|---|
| **Page stack** | `space-y-5` giữa các khối lớn |
| **Card padding** | `px-4 py-3` → `px-5 py-4` / hero `px-5 py-6 sm:px-7 sm:py-8` |
| **Form gap** | `space-y-3` |
| **Radius panel** | `rounded-xl` hoặc `rounded-2xl` (hero, login) |
| **Radius control** | `rounded-lg` (button, input, tab) |
| **Radius nav / avatar** | `rounded-full` |
| **Shadow panel** | `shadow-sm` — không multi-layer nặng |
| **Touch target** | nút/tab tối thiểu ~`min-h-10` |

---

## 6. Patterns màn hình

### 6.1 Hero banner (trang nội dung)

- Block full-width trong main: `rounded-2xl`
- Nền: `bg-gradient-to-br from-wewin-navy via-[#142852] to-wewin-navy-hover`
- Eyebrow gold-soft → H1 trắng → mô tả `text-white/80 text-sm`
- Icon trang trí lớn (gold ~40% opacity) góc phải, chỉ desktop — **không** badge nổi chồng lên hero

### 6.2 Section tabs (cấp trang)

Hàng pill/button ngang:

- Active: `bg-wewin-navy text-white`
- Idle: `border border-wewin-border bg-white text-zinc-700 hover:bg-zinc-50`
- Có icon Lucide `h-4 w-4` + label

### 6.3 Nested tabs (trong panel, vd. IELTS / Cambridge)

- Nằm dưới header panel, `rounded-t-lg`
- Active navy / idle `bg-zinc-100`

### 6.4 Stat cards

- Grid `1 → 3` cột
- `rounded-xl border border-wewin-border bg-white shadow-sm`
- Icon tile `h-10 w-10 rounded-lg bg-wewin-accent-blue-bg`
- Label nhỏ zinc-500 + số lớn zinc-900

### 6.5 Data panel + table

```
┌─ Panel (white, border, rounded-xl, shadow-sm) ─┐
│ Header: title + subtitle                         │
│ Tabs (optional)                                  │
│ Toolbar: search + select + primary button        │
│ Table                                            │
└──────────────────────────────────────────────────┘
```

- Thead: nền `zinc-50`, chữ uppercase siêu nhỏ
- Row: `border-t border-zinc-100`, hover zinc-50
- Cột học viên: avatar initials circle + tên đậm + id phụ
- Link hành động: `text-wewin-navy font-semibold` + icon `ExternalLink`

Layout hub điển hình: **main list `1fr` + aside `260px`** từ breakpoint `xl`.

### 6.6 Aside widgets

- Panel trắng chuẩn (danh sách link nền tảng)
- Hoặc panel soft amber (`border-amber-200 bg-amber-50/40`) cho tài nguyên / callout phụ — dùng có chủ đích, không lạm dụng

### 6.7 Login card

- `rounded-2xl border bg-white p-8 shadow-sm`
- Eyebrow gold `WeWIN` → title navy → mô tả zinc-600
- Input: `rounded-lg border`, focus `ring-2 ring-wewin-accent-blue/30`
- Submit full-width navy; disabled `opacity-60`
- Form: `noValidate` + lỗi inline semantic rose

### 6.8 Alerts

| Loại | Class gợi ý |
|---|---|
| Warning | `rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900` |
| Error | `rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800` |

---

## 7. Components & tương tác

### Buttons

| Variant | Style |
|---|---|
| **Primary** | `bg-wewin-navy text-white hover:bg-wewin-navy-hover rounded-lg font-semibold` |
| **Ghost on navy** | `border white/20 bg-white/5 hover:bg-white/10` |
| **Secondary / idle tab** | white + border wewin-border |
| **Soft accent (material)** | white + `border-amber-300 text-amber-900` |

Disable khi đang submit; không double-submit.

### Inputs

- Border `zinc-300` hoặc `wewin-border`
- Focus: `border-wewin-navy` + ring accent-blue mờ
- Search debounce ~300ms (pattern hub)

### Icons

- Thư viện: **Lucide React**
- Kích thước UI: `h-3.5`–`h-5` (thường `h-4 w-4`)
- Decorative hero: `h-16 w-16`

### Motion

Thanh bên đổi chiều rộng trong 200ms khi người dùng cho phép chuyển động. Khi rê chuột, chỉ đổi màu chữ hoặc màu nền.

---

## 8. Responsive

| Breakpoint | Hành vi |
|---|---|
| `< lg` | Ẩn sidebar rail; dùng drawer + overlay |
| `sm+` | Hiện tên ngôn ngữ và chữ đăng xuất. Chip quản trị hiện từ `md`. |
| `xl+` | Hub: list + aside 260px cạnh nhau |
| Mọi size | Table `overflow-x-auto`, `min-w` hợp lý; tránh tràn ngang body |

Khung nội dung chung dùng lề `clamp(10px, 1.8vw, 24px)`. Workspace và Zalo sắp xếp các cột theo chiều rộng còn lại sau khi trừ thanh bên.

- Form giao việc chuyển từ hai cột sang một cột ở chiều rộng màn hình 680px trở xuống. Giữ tiêu đề và hàng nút Hủy, Lưu ngoài vùng cuộn của nội dung.
- Zalo Desk cho phép thu gọn danh sách hội thoại khi đang xem tin nhắn trên màn hình rộng. Ở vùng hiển thị dưới 680px, nút quay lại chuyển từ cuộc trò chuyện về danh sách.
- Tab **Messenger** mở mục **Cá nhân**. Bản Windows đặt cửa sổ WebView2 riêng trong vùng nội dung, tự mở Facebook Messages. Trình duyệt thông thường có nút mở popup theo tọa độ và kích thước vùng Messenger, giữ tham chiếu để dùng lại cửa sổ khi bấm tiếp hoặc quay lại tab Chat. Nút bấm thử đưa cửa sổ lên trước và căn lại vị trí, không tự giành focus khi điều hướng. Popup vẫn tách riêng, không cố định với trang và trình duyệt có thể giới hạn tọa độ, focus, tái sử dụng cửa sổ hoặc giữ thanh địa chỉ. Nếu popup bị chặn, hiển thị hướng dẫn và liên kết mở tab mới. Mục **Fanpage** giữ hộp thư API và chỉ hiển thị biểu mẫu cấu hình khi người có quyền chọn **Thêm Fanpage** hoặc **+**.
- Zalo Desk có ba bộ lọc **Tất cả**, **Chưa đọc** và **Chưa giải quyết**. Người có quyền cập nhật dùng nút **⋮** bên phải từng hội thoại để đánh dấu hoặc gỡ dấu. Hội thoại chưa giải quyết có nền xanh lá nhạt, thêm vạch xanh khi đang mở. Đọc hoặc trả lời tin nhắn vẫn giữ dấu.
- Trong hội thoại cá nhân, sự kiện xác nhận kết bạn hiển thị ở giữa dòng thời gian cùng avatar. Hồ sơ hiển thị tên gợi nhớ, thông tin Zalo chia sẻ và tối đa sáu ảnh gần nhất còn lưu trong hội thoại của nick đang xem. Nút gọi qua điện thoại xuất hiện khi hồ sơ có số liên lạc khả dụng.
- Mục **Danh sách bạn bè** trên thanh bên Zalo Desk cho tìm theo tên hoặc số điện thoại, sắp xếp theo tên và mở hồ sơ. Trong nhóm, bấm tên để xem hồ sơ hoặc **Kết bạn** để soạn lời mời tối đa 150 ký tự. Tùy chọn chặn xem nhật ký cần quyền cập nhật và chỉ áp dụng khi gửi lời mời.
- Trong hồ sơ bạn bè hoặc hồ sơ của nick đang dùng, chọn **Chia sẻ danh thiếp**, chọn hội thoại cá nhân hoặc nhóm rồi bấm **Gửi danh thiếp**. Trên thanh soạn tin, nút **Danh thiếp** cạnh kẹp giấy chọn danh thiếp để gửi vào hội thoại đang mở. Cả hai thao tác cần nick trực tuyến và quyền gửi tin.
- Danh thiếp trong tin nhắn có mã QR để quét bằng Zalo trên điện thoại. QR nằm dưới nút nhắn tin, rộng mặc định 192px, có khoảng trắng bao quanh và tự co theo khung chat hẹp. Bấm mã để phóng to lên tối đa 224px hoặc thu nhỏ về kích thước mặc định. Với tin cũ có ID liên hệ, Desk có thể lấy lại mã khi nick trực tuyến.
- Danh sách hội thoại Desk giữ nguyên dòng xem trước khi chuyển giữa các cuộc trò chuyện. Tên người gửi trong nhóm hoặc “Bạn” đứng trước “đã gửi hình ảnh”, “đã gửi video” hoặc “đã gửi file” kèm tên file nếu có. Ảnh và video có lời nhắn thì ưu tiên hiện lời nhắn.
- Hộp thoại **Chuyển tiếp tin nhắn** liệt kê hội thoại từ người liên hệ gần nhất đến cũ nhất và có ô **Tìm theo tên**.
- Ô soạn tin Zalo Desk bám layout Zalo PC: thanh icon sticker, ảnh, tệp phía trên; ô nhập một dòng phía dưới, nút gửi bên phải. **Shift + Enter** xuống dòng, **Enter** gửi. Khi ô trống, nút thích gửi 👍.
- Khi người dùng gõ từ khóa ngắn giống Zalo (ví dụ `huhu`), Desk hiện hàng sticker gợi ý phía trên thanh soạn tin. Gợi ý lấy từ tìm sticker Zalo, bấm sticker để gửi, nút cuối mở bảng sticker.
- Nút 👍 ở góc dưới bên phải tin nhắn mở bảng cảm xúc khi bấm. Di chuột lên tin nhắn chỉ hiện các thao tác như trả lời và chuyển tiếp.
- Nút **Gửi nhiều người** cạnh tên kênh OA và Desk mở danh sách hội thoại cá nhân của nick hiện tại. Chọn người nhận, soạn tin văn bản, xem lại rồi xác nhận gửi riêng từng người. Có thể dừng sau tin đang gửi. Bảng kết quả tách tin đã gửi, bị từ chối, cần kiểm tra và chưa gửi.
- Trong nhóm, gõ `@` để tìm và cuộn danh sách thành viên. Chọn **@all · Mọi người** bằng chuột, Tab hoặc Enter để nhắc cả nhóm. Hỗ trợ tìm bằng `@all`, `@mọi người` và `@moi nguoi`. Khi đang gửi, ô soạn vẫn nhận nội dung tiếp theo.
- Nút **A** trên thanh soạn tin hoặc **Ctrl + Shift + X** bật thanh định dạng: đậm, nghiêng, gạch dưới, gạch ngang, màu đỏ/cam/vàng/xanh, cỡ chữ, xóa định dạng, danh sách, thụt lề, hoàn tác/làm lại và mở rộng ô soạn. Khi gửi, Desk chuyển nội dung thành chữ thường kèm khoảng style Zalo. Tin quá dài được tự chia thành nhiều đoạn nhỏ rồi gửi lần lượt, giống Zalo gốc.
- Trong thông tin hội thoại 1–1, tài khoản có quyền cập nhật dùng **Đổi tên** để đặt hoặc xóa tên gợi nhớ trên Zalo khi đang kết nối. Nút bảng màu **Hiển thị khi trả lời** trên thanh công cụ Zalo Desk mở phần chỉnh biệt danh và màu của nhân viên đang đăng nhập. Để trống biệt danh hoặc chọn màu **Tự động** để dùng giá trị mặc định.
- Tin thiệp, vị trí, danh thiếp, ngân hàng và OA hiện thành thẻ trong luồng chat. Tin link hiện URL, lời nhắn, tiêu đề đậm, mô tả và tên miền trong cùng bóng chat. Danh sách hội thoại chỉ hiện lời nhắn của link, hoặc tiêu đề khi không có lời nhắn. Trích dẫn nằm trên nội dung tin. Tin thu hồi giữ chỗ với dòng **Tin nhắn đã được thu hồi**. Cảm xúc hiện dưới bóng tin. Tin gửi cuối cùng hiện **Đã gửi**, **Đã nhận** hoặc **Đã xem**. Khi đối phương đang nhập, Desk hiện dòng đang soạn tin phía trên ô gửi. Tên và màu nhân viên trên tin gửi từ Desk được giữ nguyên.

---

## 9. Checklist khi thiết kế màn mới

1. Có eyebrow gold + hierarchy chữ giống hero/header không?
2. Primary action có dùng **navy** (không tím / không gradient CTA lạ) không?
3. Panel có `rounded-xl/2xl` + `border-wewin-border` + `shadow-sm` không?
4. Nền trang có cảm giác gradient nhẹ (không flat xám) không?
5. Tab active = navy đặc; idle = trắng/zinc — nhất quán chưa?
6. Badge trạng thái dùng semantic (emerald / amber / rose / sky / violet theo bảng trên)?
7. Mobile: toolbar wrap được, table scroll ngang, không phá header sticky?
8. Copy UI tiếng Việt rõ; số giờ theo **Asia/Bangkok (UTC+7)** nếu hiện thời gian?

---

## 10. Ví dụ nhanh (Tailwind mental model)

**Primary button**

```html
<button class="rounded-lg bg-wewin-navy px-3 py-2 text-sm font-semibold text-white hover:bg-wewin-navy-hover">
  Làm mới
</button>
```

**Panel**

```html
<section class="rounded-xl border border-wewin-border bg-white shadow-sm">
  ...
</section>
```

**Hero**

```html
<section class="relative overflow-hidden rounded-2xl bg-gradient-to-br from-wewin-navy via-[#142852] to-wewin-navy-hover px-5 py-6 text-white sm:px-7 sm:py-8">
  <p class="text-[11px] font-bold uppercase tracking-[0.18em] text-wewin-gold-soft">WeWIN · …</p>
  <h1 class="mt-2 text-2xl font-bold tracking-tight sm:text-3xl">…</h1>
  <p class="mt-2 max-w-xl text-sm text-white/80">…</p>
</section>
```

---

Ở Lớp của tôi, khi server đặt CLASS_WEB_MAX_MODE=READ_ONLY, giao diện dùng chế độ hiệu lực READ_ONLY và các cờ canEdit/canPublish/canDiscard từ server để khóa nhập, mở khóa, bỏ nháp và phát hành. Quyền checkbox của tài khoản không vượt giới hạn vận hành này.

Chế độ xem dùng trang Buổi học, không dùng ô nhập bị vô hiệu hóa. Trên điện thoại có sáu lối tắt và bộ chọn mục thay cho thanh tab phải kéo ngang. Hiển thị cả chữ và biểu tượng cho trạng thái đọc. Đếm theo cơ sở và từ khóa; chỉ nhắc điểm danh khi có lịch phù hợp hoặc có dữ liệu thật trong ngày. Ngày buổi học tách biệt với thời điểm cập nhật.

## 11. File tham chiếu trong repo

| File | Nội dung |
|---|---|
| `src/app/globals.css` | Tokens, body gradient, sidebar, nav-active |
| `src/app/layout.tsx` | Font Be Vietnam Pro |
| `src/components/admin-shell.tsx` | Header + sidebar + main frame |
| `src/components/hub-home.tsx` | Hero, tabs, stats, table, aside |
| `src/components/login-form.tsx` | Auth card |
| `src/components/fastbots-chats.tsx` | List/filter/detail pattern phụ |

Khi thiết kế Figma / wireframe: đặt **navy `#0D1B3E`** và **gold `#D4AF37`** làm cặp brand cố định; surface sáng `#F3F5F8` / trắng; radius 12–16px cho panel; nav active dạng pill gradient navy→gold.

### Contracts → Tư vấn luật và hợp đồng

Gợi ý mở đầu gồm tư vấn luật, rà soát trước khi ký, soạn điều khoản và kiểm tra hóa đơn. Hiển thị dòng “Rủi ro cao” và “Rủi ro trung bình” bằng khung có biểu tượng cảnh báo, giữ nguyên văn bản khi gửi lại hội thoại. Khi API trả `LEGAL_OUT_OF_SCOPE`, giữ bản nháp để người dùng bổ sung vấn đề pháp lý. Không đưa câu hỏi bị từ chối vào lịch sử.

Trang Contracts đặt các tab lên `PanelTopbar` (kicker `Contracts`) trong khung nền gradient đồng bộ với Dashboard, Workspace và IT Help Desk. Tab `legal` dùng biểu tượng cân và ẩn bộ lọc thời gian. Khung trò chuyện hỗ trợ kéo thả và dán (paste) mọi loại tệp, nhiều tệp cùng lúc, và dán lại cùng một ảnh nhiều lần, trong giới hạn dung lượng của Claude, tải khi mở tab và giữ lịch sử trong bộ nhớ khi chuyển qua lại giữa các tab Contracts. Ảnh đính kèm hiện bản xem trước, không hiện tên tệp hay dung lượng; tài liệu khác vẫn hiện tên và dung lượng. Luôn hiển thị lưu ý về dữ liệu gửi cho Anthropic và giới hạn tư vấn AI. Hiển thị nguồn theo từng câu trả lời, cảnh báo khi thiếu trích dẫn hoặc phản hồi bị ngắt.

Khi có ngữ cảnh LEGAL DEPARTMENT, hiển thị tên bộ tài liệu ở tiêu đề, lưu ý gửi ngữ cảnh cho Anthropic và danh sách tệp đã gửi theo từng phản hồi. Tách danh sách này khỏi nguồn web được trích dẫn. Khi chưa kết nối, ghi rõ trạng thái ở tiêu đề.

### Zalo và WeWIN Agent

- Zalo: ADMIN có OA/XVNT/NTL; OFFICE có OA và đúng tab cơ sở NTL/XVNT đã gán trên tài khoản. Các thành viên cùng cơ sở dùng chung các nick của cơ sở đó; ADMIN thêm nick bằng dấu **+** trên avatar góc dưới rail. Bỏ tab cá nhân.
- Nhãn tài khoản: `MARKETING` → Marketing; `OFFICE` → Sale (Office), giữ giá trị role OFFICE để tương thích.
- Sidebar: **WeWIN Agent** (biểu tượng Telegram/Send) ngay dưới vị trí Zalo, ACA/MARKETING/OFFICE/ADMIN; `/wewin-agent` có tab Telegram, ChatGPT, Claude, Gemini theo quyền. Telegram cho ACA/ADMIN; thẻ GPT theo team (ACA, Marketing, Sale); ADMIN thấy cả ba GPT. Claude và Gemini mở trang web chính thức để đăng nhập tài khoản riêng. Mỗi thành viên mở GPT bằng tài khoản ChatGPT riêng. Thiếu link thì hiện chờ cấu hình.
