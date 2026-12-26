# WeWIN Admin Panel — Data & API Guide

Hướng dẫn **schema nóng**, **pattern API**, và **truy vấn an toàn** để AI / kỹ sư không phá index, DTO, hoặc contract hiện có. Đọc kèm [`PROJECT_STRUCTURE.md`](./PROJECT_STRUCTURE.md), [`EPES-WeWIN-Standard.md`](./EPES-WeWIN-Standard.md).

Nguồn chân lý: `prisma/schema.prisma`, `src/lib/api-auth.ts`, `src/lib/db.ts`, các `**/schemas.ts`.

---

## 1. Database client

```ts
import { prisma } from "@/lib/db"; // singleton — không new PrismaClient() theo request
```

- Transaction **ngắn**: không gọi HTTP ngoài (hub, Drive, mail, OpenAI) trong `$transaction` đang mở.
- Connection budget trên VPS Postgres: Prisma + `sale-pipeline-server.mjs` + `working-schedule-server.mjs` (`pg.Pool({ max: 1 })`) + cron — giữ tổng pool dưới `max_connections` local.
- Production dùng Postgres local (`127.0.0.1`); `DATABASE_URL` và `DIRECT_URL` cùng host. Local/dev có thể dùng Postgres riêng (xem `.env.example`).
- Hai máy chạy `localhost:3000` với PostgreSQL local riêng có dữ liệu tài khoản riêng. Để dùng chung tài khoản, các máy truy cập cùng ứng dụng tại `admin.wewin.edu.vn`; CRUD tài khoản ghi vào PostgreSQL của server xử lý request, không tự đồng bộ database giữa các máy.
- Đồng bộ một lần từ production về Docker Postgres local: `node scripts/sync-accounts-from-vps.mjs` xem trước, thêm `--apply` để chạy. Script chỉ đọc production qua SSH, bắt buộc database đích ở localhost, sao lưu toàn bộ DB local bằng `pg_dump` vào `.local-backups/` (gitignored), rồi đồng bộ trường tài khoản, mật khẩu băm, ảnh và quyền. Giữ ID local của tài khoản khớp để giữ liên kết; tài khoản chỉ có ở local được lưu trong backup trước khi loại khỏi bản sao. Cuối cùng đối chiếu toàn bộ trường đã đồng bộ. Đây là bản sao tại thời điểm chạy, không phải đồng bộ liên tục.
- Danh sách `/admin/accounts` đọc trực tiếp API với `no-store`, tải lại khi quay về tab/cửa sổ và sau CRUD. Request cũ bị huỷ khi đổi bộ lọc; tạo tài khoản xong xoá bộ lọc để tránh ẩn tài khoản vừa tạo.
- Kiểm tra CRUD local: chạy dev server, sau đó `npx tsx scripts/test-admin-users.ts`. Script tạo tài khoản tạm, kiểm tra API (gồm `position`, `hrTeams`, `active`) + dữ liệu PostgreSQL và dọn tài khoản thử nghiệm khi kết thúc.
- Danh sách tài khoản và danh mục nhân sự Workspace dùng chung một bảng `AdminUser` (`position`, `hrTeams`, `active`). Tạo/sửa/xoá tài khoản thực hiện ở `/admin/accounts`; `/workspace?tab=teams` không còn form "Thêm nhân sự" (chỉ sửa trường HR qua modal và ngừng hoạt động `active = false`). `active = false` không khoá đăng nhập. Giao diện `/admin/accounts` xóa cache Workspace sau thao tác tài khoản, Workspace tải lại khi quay về tab/cửa sổ.

---

## 2. Models hay đụng (hot path)

| Model | Dùng cho | Ghi chú lean |
|---|---|---|
| `AdminUser` | Login, accounts, avatar, Workspace HR (`position`, `hrTeams`, `active`) | List: `leanUserSelect` — **không** trả `passwordHash` / `avatarData`; avatar qua `/api/account/avatar`; index `(active, fullName)` |
| `AdminAuthEvent` | Audit login/logout | Index `(event, createdAt)`, GIN username/email |
| `PlacementAttempt` | Chinese local + placement fallback | List lean columns; index `(source, finishedAt)`, `(source, studentName)` |
| `FastbotsConversation` | Hub chats + webhook | List không `rawPayload`; webhook batch upsert |
| `BugTicket` / attachments | IT help desk | List không blob ảnh; Drive file id riêng |
| `FeatureAnnouncement` | Ticket features | Unread / read-all paths có index |
| `SidebarNoticeCursor` | Sidebar unseen watermark | channel `tickets`: visit `/tickets` → `POST /api/tickets/bugs/seen`; Zalo badge = `_sum(unreadCount)` |
| `Workspace*` | Workspace board | Board dùng `AdminUser` cho danh mục nhân sự; **bỏ** `description` Text; hydrate qua `/api/workspace/descriptions` |
| `Wework*` | `/wework` quản lý công việc | List `take` + cursor; không dump toàn bộ task. Index `(spaceId, listId, status, dueDate)`, `(assigneeEmail, status, dueDate)`, follower `email`, recurrence `nextRunAt`. Mail `WeworkAssignmentMail` gửi ngoài transaction. Danh mục người nhận lấy từ `AdminUser` đang `active`. |
| `WeWinAcademicSnapshot` | Academic overview | Directory lean `select`; section `metrics` (persist lúc sync theo ngày Bangkok; detail sync chỉ refresh profile liên quan); overview TTL 30s; live `payload` chỉ class thiếu/stale metrics |
| `ZaloConversation` / `ZaloMessage` | Zalo OA inbox | List lean (`displayName`→`customerName`, `avatarUrl`); hồ sơ/SĐT/nhãn chỉ ở `GET .../info`; enrich `user/detail`; Socket.IO push sau ingest/reply/seen/reaction |
| Sale / working-schedule tables | Qua `.mjs` servers | GET summary mode — không dump full blob nếu UI chỉ cần tóm tắt |
| `TaxLookupCache` | Gợi ý tên/địa chỉ công ty trên `/xuat-hoa-don` | PK `taxCode`; TTL 90 ngày; không lưu CCCD/SĐT/email của đơn |

**Quy tắc index:** mọi `where` / `orderBy` mới trên bảng tăng theo thời gian → thêm `@@index` **cùng PR**. Thứ tự composite: **equality → range/null → sort**.

Migration: `npm run db:migrate -- --name <verb_noun>` · production `npm run db:deploy`. Không sửa migration đã áp dụng.

---

## 3. Pattern Route Handler

```ts
export const runtime = "nodejs";
const NO_STORE = { "Cache-Control": "private, no-store" };

export async function GET(request: Request) {
  const auth = await requirePanelApi(); // hoặc requireAdminApi / requireSalePipelineApi
  if (!auth.ok) {
    return NextResponse.json({ code: auth.code }, { status: auth.status, headers: NO_STORE });
  }

  const parsed = querySchema.safeParse(...);
  if (!parsed.success) {
    return NextResponse.json({ code: "INVALID_INPUT", ... }, { status: 400, headers: NO_STORE });
  }

  const data = await someService(auth.user, parsed.data);
  return NextResponse.json(data, { headers: NO_STORE });
}
```

### Quyền trang và CRUD theo tài khoản

ADMIN có quyền Tài khoản mở `/admin/accounts/[id]/permissions`. API `PUT /api/admin/users/[id]/permissions` nhận `{ selected: string[], writes?: string[], updatedAt: string }`, kiểm tra từng khóa thuộc danh mục trang/tab cho tài khoản panel. Admin có thể chọn mọi mục, kể cả ngoài mặc định vai trò, đội và cơ sở. Bản ghi cũ trả 409. Admin đang đăng nhập phải giữ Xem và Sửa tài khoản.

Hai mảng `AdminUser.hiddenPages` và `grantedPages` chỉ lưu ngoại lệ. Mảng rỗng dùng mặc định theo vai trò. Mọi vai trò panel có Xem, Tạo, Sửa ở Dự án và Công việc. Quyền ghi dùng khóa `page:create|update|delete`, các ngoại lệ từ chối nằm trong `hiddenPages`. `writes` chỉ nhận thao tác được hỗ trợ trên trang đã chọn. Client cũ không gửi `writes` sẽ giữ các hạn chế đã lưu. Khi đổi vai trò bằng API quản lý tài khoản, hệ thống xóa quyền cấp thêm. Mọi vai trò panel có thể được cấp mọi trang/tab, gồm Học vụ, Sale Pipeline, Contracts, Zalo từng cơ sở, từng GPT/Telegram, Tài khoản và Nhật ký. Quyền xem không đổi quyền sửa tài khoản, phân quyền, quản lý team hay phân công lớp. Tài khoản ngoài ADMIN được cấp Tài khoản chỉ xem danh sách; POST/PATCH/DELETE và trang sửa phân quyền vẫn dành cho ADMIN. Các tab Workspace dùng chung dữ liệu board đã lọc theo người dùng. Tạo dự án/công việc không yêu cầu quản lý team. Board trả thêm `creation.teams` và danh sách tên/email nhân sự cho bộ chọn, giữ hồ sơ HR và dữ liệu dự án/công việc theo phạm vi cũ. `createdById` lưu người tạo, người tạo được xem và sửa bản ghi của mình khi có quyền Sửa. Khi tạo công việc, dự án và công việc cha phải thuộc dữ liệu được phép xem và cùng team. Team trống dùng nhóm Chung, không gán quyền trưởng nhóm cho người tạo. Quản lý team vẫn dành cho Workspace admin. Quyền bị thu hồi trong màn phân quyền vẫn có hiệu lực. Tổng quan IT Ticket chỉ tải những danh sách được cấp quyền.

`getSessionUser` xác thực chữ ký rồi đọc tài khoản và cấu hình Workspace song song theo khóa chính. Dùng `canSee` và `tabsFor` với danh sách do máy chủ tính. Kiểm tra cả URL trực tiếp, API dữ liệu, iframe, Socket.IO và cầu nối SSO. Khi thay đổi quyền, phiên cũ dùng quyền mới ở request kế tiếp. Tải lại trang đang mở để cập nhật giao diện.

### Headers

`requirePanelApi({ page })` kiểm tra quyền hiện tại của tài khoản cho mọi vai trò panel. Khi không truyền `page`, `TEACHER` / `TA` vẫn cần `{ allowTeaching: true }` (tài khoản cá nhân và sidebar notices). Sidebar notices chỉ tính các trang đã được cấp quyền.

Thông báo trên tab trình duyệt dùng namespace Socket.IO `/notices` qua đường dẫn `/api/zalo/realtime`. Máy chủ xác thực phiên và chỉ phát `notice:new` kèm tên nguồn `tickets`, `zaloOa` hoặc `zaloDesk`. Ticket mới loại trừ người gửi. Bản tin tính năng mới hoặc đã chỉnh sửa cũng thuộc IT Ticket. Mọi vai trò nhận tín hiệu theo trang/tab được cấp. Zalo Desk kiểm tra lại cơ sở mặc định và quyền cấp thêm trong DB khi phát. Lịch sử đồng bộ và tin tự gửi không phát tín hiệu.

Tab nền giữ tiêu đề báo tin đến khi người dùng quay lại. Tab đang hoạt động hiển thị tối đa 8 giây. Web Audio phát tiếng báo sau khi trình duyệt cho phép. Các tab cùng tài khoản dùng chung mốc thời gian phát âm thanh trong 1,5 giây. Khi mất Socket.IO, trình duyệt kiểm tra số chưa đọc theo từng nguồn mỗi 60 giây, kể cả ở tab nền. Lần tải đầu làm mốc và không báo lại tin cũ.

Mặc định trang chủ GV/TA chỉ có Tổng quan; Lịch làm việc là trang riêng. Học vụ mặc định cho ADMIN, ACA, LEADER; ADMIN có thể cấp thêm. Quyền Lớp của tôi không tự cấp quyền xem/sửa từng lớp. Xem [Class Web](class-web/README.md) về phân công, quyền từng lớp, hợp đồng đồng bộ và các chế độ vận hành. Kiểm thử: `npx tsx scripts/test-page-permissions.ts`; với dev server và database local, `npx tsx scripts/test-page-grants.ts` tạo tài khoản tạm, kiểm tra cấp/thu hồi quyền qua API, URL trực tiếp, SSO và Socket.IO rồi xóa tài khoản thử.

| Loại endpoint | Cache-Control |
|---|---|
| Auth, ghi, admin, tickets, SSO, workspace mutate | `private, no-store` |
| Dashboard, placement và attempts có quyền theo tài khoản | `private, no-store` |
| Cron / webhook / internal sync | `no-store` + secret `timingSafeEqual` |
| Public `/api/public/register` và `/api/public/tax-lookup` | `private, no-store`; không cần session |

### Lỗi JSON

```json
{ "code": "SCREAMING_CODE", "message": "tuỳ chọn", "fields": { } }
```

Không trả stack, SQL, hay chi tiết hạ tầng. Map `code` ở UI.

---

## 4. Validation (Zod)

- Validate **mọi** body/query ở server dù client đã check.
- Bound string/array (`max`, `take` ≤ 100 hoặc trần domain).
- Schema dùng chung: `src/lib/<domain>/schemas.ts` (ví dụ `workspace/schemas.ts`, `tickets/schemas.ts`, `auth-credentials.ts`).
- Email: trim + lowercase. Login identifier có `@` → rule email đầy đủ.

---

## 5. Soft-nav & client cache

File: `src/lib/client-cache.ts` (`peekCache` / `isCacheFresh` / `cachedFetch` / `invalidateCache` / `setCache` / `prefetchNavData`).

`peekCache` trả dữ liệu còn trong cửa sổ stale (TTL + 30 phút). `isCacheFresh` chỉ đúng khi còn trong TTL. Hết TTL: vẽ bản cũ ngay, rồi `cachedFetch` tải lại. `prefetchNavData` chỉ warm `/api/dashboard` và `/api/workspace/board` sau ~250ms hover/focus, tối đa 1 request, và hủy khi chuột hoặc focus rời. Tickets / hub ngoài / Zalo không prefetch (Tickets dùng query có `month` nên warm `bugs?page=1` vô ích).

Ba key được ghi `sessionStorage` (`wewin-data-cache`, trần ~400KB/entry): `/api/dashboard`, `/api/workspace/board`, `zalo-desk:conv:{accountId}`.

| Màn | TTL gợi ý | Force khi nào |
|---|---|---|
| Dashboard home | ~45s | Nút làm mới |
| Product panels | 30–45s | Nút làm mới / đổi filter có chủ đích |
| Workspace board | ~30s | Nút tải lại; sau mutate → `setCache` board mới |
| Admin users / auth-events | ~30s | Nút làm mới `force`; sau mutate users → `invalidateCachePrefix` |
| Tickets bugs/features/archive | ~30s | `reload()` invalidate prefix rồi bump `reloadKey` |
| Sidebar notices / my-tasks | ~45s | Event refresh sau mutation; poll **không** `force` mỗi tick |

Poll: ≥ 10s (thường 60s); chỉ khi `document.visibilityState === "visible"`.

---

## 6. Outbound & nền tảng

| Đích | Module | Timeout / ghi chú |
|---|---|---|
| Product hubs | `aggregate-*`, `*-attempts`, `dailytalk-admin` | ~10–12s; DailyTalk có TTL in-process 30s + inflight dedupe |
| Google Drive | `src/lib/tickets/drive.ts` | gaxios `timeout` 8s; cron xóa có concurrency + deadline |
| Mail | `src/lib/mail.ts` | `AbortSignal.timeout` |
| FastBots webhook | `src/lib/fastbots/store.ts` | Idempotent upsert batch trong transaction |

Long-running (AI grade, FFmpeg, sync nặng): **không** fire-and-forget trong request handler — queue / worker / cron có idempotency.

---

## 7. Workspace description contract

- Tab **Team & nhân sự** mặc định bật cho ADMIN và OFFICE. Quyền quản lý dữ liệu Workspace vẫn theo các guard hiện có.
- Khi tạo hoặc sửa công việc, chỉ email vừa được thêm và khớp tài khoản AdminUser được xếp hàng vào `WorkspaceAssignmentMail` trong cùng giao dịch. Khóa ngoại tới người được giao tự hủy thư đang chờ khi gỡ phân công. Thay đổi trạng thái hoặc giữ nguyên người nhận không gửi lại.
- `after()` xử lý sau phản hồi. Worker Node của VPS kiểm tra mỗi 15 giây để tiếp tục sau khởi động lại. Mỗi lần lấy tối đa 10 thư qua index `(sendAt, id)`, giữ lượt xử lý 120 giây. Mỗi người nhận một thư riêng. Resend dùng khóa chống trùng theo ID thư, timeout 8 giây, tối đa 5 lần thử cho lỗi mạng, 429 hoặc 5xx. Lỗi cuối ghi ID vào log.
- Dùng `RESEND_API_KEY`, `MAIL_FROM` và `NEXT_PUBLIC_ADMIN_ORIGIN` hiện có. Khi thiếu khóa, thư chờ trong DB. Kiểm thử với cơ sở dữ liệu cục bộ trống đã chạy migration bằng `WEWIN_TEST_DB=1 node --conditions=react-server --import tsx scripts/test-workspace-assignment.ts`. Script mô phỏng Resend và tạo dữ liệu thử.
- `GET /api/workspace/board` trả project/task với `description: ""` (payload lean).
- Trước khi mở editor / detail: `GET /api/workspace/descriptions?kind=tasks|projects&id=...` (cùng quyền xem board).
- Lưu vẫn gửi full `description` trong POST `/api/workspace/records` — **không** để form lưu chuỗi rỗng vì chưa hydrate.

---

## 8. Zalo OA inbox + Socket.IO

- REST: `GET/POST /api/zalo/conversations*` (list `q` tìm tên, preview, userId, SĐT, alias), `POST .../reply` (text + `quoteMessageId` tuỳ chọn), `POST .../send-media` (JPG/PNG ≤1MB, GIF ≤5MB, PDF/DOC/DOCX/CSV ≤5MB), `POST .../send-sticker`, `POST .../react`, `GET/PATCH .../info`, `POST .../tags`, `POST .../template` (`request_user_info` / `list` / ZBS UID / ZNS SĐT), `GET /api/zalo/stickers`, `GET /api/zalo/oa-info` (`getoa` + mẫu ZBS ENABLE; `?templateId=` lấy `listParams`), webhook `POST /api/webhooks/zalo` — lean DTO; không trả token OA. Theo [Zalo OA](https://oa.zalo.me/home/documents/guides/tin-tu-van), tin tư vấn qua OpenAPI có khung 7 ngày từ tương tác cuối và có thể tính phí sau 48 giờ. Desk chỉ dùng `lastInboundAt` để cảnh báo vì có thể thiếu tương tác. Zalo quyết định khả năng gửi.
- History sync: sau login panel (nếu có quyền `zalo.oa`) và sau OAuth OA, server kéo đầy đủ Official API (`listrecentchat`, hội thoại đã lưu, rồi `user/getlist` + `conversation`, 10 tin/trang). Mở inbox OA gọi `POST /api/zalo/history-sync` với `{ mode: "recent" }` — chỉ tin mới + hội thoại đã có trong DB, xong trong khoảng vài chục giây. Nút Đồng bộ gửi `{ mode: "full" }`. Gói OA Tăng trưởng giới hạn 100 request/phút; sync mặc định ~50 request/phút (`ZALO_OA_HISTORY_PACE_MS`, mặc định 1200) và chờ hết cửa sổ phút khi gặp `-32`. Idempotent theo `zaloMsgId`. Không tăng unread. `historySyncedAt` chỉ ghi khi mọi hội thoại kéo xong. `ZALO_OA_HISTORY_SYNC=0` tắt. Local/dev không refresh token OA production. `GET /api/zalo/conversations` trả `sync.running`, `sync.phase`, `sync.processedUsers`, `sync.totalUsers`, `lastHistorySyncAt`, `conversationCount`, `messageCount`. Official API chỉ trả phần lịch sử Zalo còn cho phép đọc; tin đã lưu từ webhook vẫn giữ trong DB.
- Thread GET: latest page (`take`≤80), `before` ISO để load tin cũ hơn, `refreshProfile=1` force enrich `user/detail`. Response có `hasMore`.
- Access: mặc định ADMIN + OFFICE; các vai trò khác cần cấp thêm `zalo.oa`. REST và Socket.IO kiểm tra quyền hiện tại.
- Realtime: Socket.IO path `/api/zalo/realtime` (custom `server.mjs`; avoid `socket.io` in URL — ad blockers). Auth = cookie `wewin_session` + quyền `zalo.oa` trong DB (không tin role từ client).
- Events: `conversation:upsert`, `message:new`, `message:updated` (reaction / đã nhận / đã xem / bổ sung `mediaUrl`), `profile:updated`. Phát tới từng socket sau khi kiểm tra quyền hiện tại; room không tự cấp quyền nhận nội dung. Webhook nhận tin text/ảnh/GIF/sticker/file/link/thoại/video/vị trí/danh thiếp, `follow`/`unfollow`, `user_click_chatnow`, `user_submit_info`, `user_seen_message`, `user_received_message`, reaction. Tin OA đã lưu theo `zaloMsgId` được bổ sung `mediaUrl`/payload khi webhook hoặc history trả URL. History sync map thêm file/video/voice/GIF và lưu `mediaUrl`.
- UI: Desk-like shell (rail/list/thread/composer); Socket.IO + backup poll ≥10s (pause khi tab ẩn; poll lại khi focus/visible). Composer OA: sticker (catalog công khai `stickers.zaloapp.com`, không dùng API Desk), ảnh/GIF, file, quote, reaction, mẫu CS, ZBS/ZNS. Sidebar info lấy `GET .../info` (shared_info, alias, tags, notes nội bộ, quota, khung 7 ngày). List GET soft-backfill tối đa 5 profile. `GET /api/zalo/realtime-health` → `ioAttached`, `webhookSameProcess`, `entrypointHint` (`node server.mjs`). Webhook + Socket.IO phải cùng process; nếu `ioAttached=false` UI chỉ bắt kịp qua poll. OA chỉ dùng Official API, không `zca-js`.
- Hub `/zalo?tab=oa|xvnt|ntl|personal|messenger|history`: đổi tab bằng `history.replaceState` (không refetch RSC). Panel đã mở được giữ mounted; tab ẩn tạm dừng backup poll rồi bắt kịp khi mở lại. Sidebar ghi **Chat**. Chat History FastBots chuyển từ trang chủ sang tab `history`.
- `zalo.messenger` cho phép vào tab Messenger. Mục Cá nhân mở trực tiếp `https://www.facebook.com/messages/` trong trình duyệt ngoài hoặc WebView2 InPrivate của bản Windows. Panel chỉ gửi tọa độ vùng hiển thị hoặc yêu cầu ẩn đến ứng dụng Windows. Không truyền thông tin đăng nhập, cookie hay nội dung Messenger cá nhân qua API WeWIN. Mục Fanpage vẫn dùng `/api/messenger` và quyền tạo cho kết nối, trả lời.

---

## 8b. Zalo Desk (personal multi-nick, zca-js) — tách OA

- `POST /api/zalo-desk/accounts/[id]/friend-actions` phục vụ tìm SĐT, trạng thái quan hệ và danh sách lời mời của nick. Thao tác `invite` và `open` cần quyền create. `accept`, `reject`, `undo` cần update. Máy chủ kiểm tra lại quan hệ trước khi gửi thay đổi. Sự kiện Socket.IO `friend:change` báo các phiên được xem nick tải lại trạng thái.
- `GET /api/zalo-desk/accounts/[id]/friends` tìm theo tên không dấu hoặc SĐT, nhận `offset` và `take`. Danh sách được cache 60 giây theo phiên Zalo, lọc trước khi phân trang.
- `POST /api/zalo-desk/conversations/[id]/send-card` nhận `uid` và `includePhone` (mặc định false), yêu cầu create. Máy chủ chọn phiên theo hội thoại và tra danh thiếp từ nick hiện tại hoặc danh bạ của nick đó. Mỗi danh thiếp được gửi bằng `sendCard`, lưu theo mã tin của Zalo cùng `meta.contact` và nhân viên thực hiện. Khi chọn nhiều người, Desk gửi tuần tự và dừng ở lỗi đầu tiên. Các danh thiếp đã gửi thành công được bỏ khỏi lựa chọn.
- Tin danh thiếp lưu avatar ở `mediaUrl` và ảnh QR do Zalo trả về ở `thumbUrl`. Nếu thiếu QR hoặc ảnh hết hạn, `GET /api/zalo-desk/conversations/[id]/contact-qr?messageId=…` kiểm tra quyền xem nick và tra UID từ tin danh thiếp còn hiệu lực trong đúng hội thoại, rồi chuyển hướng tới ảnh QR của Zalo.

- Tag cả nhóm dùng UID `-1` của zca-js với nhãn `@all` hoặc `@mọi người`. Desk kiểm tra vị trí UTF-16 trên văn bản sau khi cắt khoảng trắng cho cả tin chữ lẫn chú thích tệp. Khi Zalo chỉ trả một phần hồ sơ nhóm, Desk đối chiếu danh sách ID và tải bổ sung tên còn thiếu theo trang.

- `ZaloDeskConversation.unresolved` mặc định là `false`, dùng chung theo hội thoại của từng nick. `POST /api/zalo-desk/conversations/[id]/actions` với `{"action":"setUnresolved","unresolved":true}` yêu cầu quyền cập nhật của nick tương ứng và phát thay đổi qua Socket.IO. Dùng `false` để gỡ dấu. Trạng thái này chỉ lưu trong Desk, độc lập với số tin chưa đọc.
- `GET /api/zalo-desk/conversations?accountId=…&unresolved=1` trả về danh sách đã đánh dấu, phân trang bằng `afterId` từ giá trị `next` của trang trước. Luồng này không thay đổi mốc đồng bộ tin nhắn.

- **Không** dùng `/zalo`, `/api/zalo/*`, webhook OA, hay models `ZaloConversation` / `ZaloMessage` OA.
- UI mặc định: ADMIN → `/zalo?tab=oa|xvnt|ntl`; OFFICE → OA + Desk theo `AdminUser.campus`. ADMIN có thể cấp thêm `zalo.xvnt` và `zalo.ntl` cho bất kỳ vai trò panel nào. `/zalo-desk` chuyển tới tab đã được cấp. REST `/api/zalo-desk/**`; lib `src/lib/zalo-desk/`; Prisma `ZaloDesk*`.
- Unofficial personal Zalo via `zca-js` (QR + encrypted session cipher). Desk không giới hạn số lượt gửi theo phút hoặc ngày. **Rủi ro ToS/ban nick** vẫn còn do Zalo có thể hạn chế gửi hoặc khóa tài khoản.
- Mặc định ADMIN xem mọi nick campus; OFFICE chỉ nick có label chính xác bằng campus hiện tại trong DB. Quyền cấp thêm `zalo.ntl`/`zalo.xvnt` mở mọi nick dùng chung của cơ sở đó. Nick `PERSONAL` gắn `ownerUserId` và chỉ chủ nick xem/nhận realtime. Nút **+** trên thanh tab Chat tạo nick campus (ADMIN) hoặc Zalo cá nhân. Grant nick theo cơ chế cũ không mở rộng quyền.
- Realtime: Socket.IO path `/api/zalo-desk/realtime` (second IO on `server.mjs`). Publish trực tiếp từng socket sau khi kiểm tra campus hiện tại; không dùng room do client chọn để cấp quyền. Events `account:status`, `conversation:upsert`, `message:new`, `typing`.
- `POST /api/zalo-desk/conversations/:id/actions` với `action: "setNickname"` đổi tên gợi nhớ trên Zalo cho hội thoại 1–1. Cần quyền cập nhật của cơ sở và kết nối Zalo. `nickname: null` xóa tên gợi nhớ. Desk lưu sau khi Zalo xác nhận và đối chiếu theo tài khoản khi nhận sự kiện alias, làm mới danh sách hoặc đồng bộ điện thoại. Tên trên Zalo được ưu tiên, bao gồm cả những tên đã đặt hoặc xóa trước đó.
- `GET` và `PATCH /api/zalo-desk/operator-profile` dùng quyền cập nhật Zalo Desk để xem và sửa biệt danh, màu của tài khoản đang đăng nhập. `PATCH` nhận `nickname` và `color`, với `null` để khôi phục giá trị mặc định từng mục. Tin văn bản, tệp và sticker gửi từ Desk lưu ID và tên nhân viên từ phiên đăng nhập. DTO tra theo ID để dùng thiết lập hiện tại cho cả lịch sử có thông tin người gửi. Khi tài khoản đã bị xóa, Desk dùng tên đã lưu và màu tự động.
- Session blob never returned to client; encrypt with `SESSION_SECRET` prefix `wewin-zalo-desk:`.
- CRM nhẹ: `ZaloDeskContact` (tags[], pipelineStage); auto-upsert on inbound DM.
- Avatar: account qua `fetchAccountInfo` khi connect; directory soft-sync `getAllFriends` + `getGroupListV3` (fallback `getAllGroups` + `getGroupInfo`); missing avatar backfill ≤5/list; UI dùng `ZaloAvatar`.
- Package: `zca-js` npm-aliased → `@softtynet/zca-js` (preload + `requestOldMessages`).
- Bình chọn nhóm dùng `GET /api/zalo-desk/conversations/:id/board?polls=1` để lấy bình chọn trong 40 mục đầu của bảng tin Zalo. Desk ghép theo ID hoặc tiêu đề duy nhất trong nhóm đối với thông báo cũ từ điện thoại. Khi không ghép được, Desk giữ nguyên tin nhắn. Sự kiện `poll:change` chỉ yêu cầu tải lại dữ liệu qua API có kiểm tra quyền.
- `POST /api/zalo-desk/conversations/:id/actions` hỗ trợ `createPoll` và `votePoll`. Máy chủ kiểm tra ID bình chọn, trạng thái và phương án theo bảng tin của nhóm trước khi gọi `votePoll` của zca-js. Mảng `optionIds` rỗng dùng để rút phiếu. DTO không trả danh sách người bỏ phiếu và ẩn kết quả trước khi bình chọn nếu nhóm yêu cầu. Chạy kiểm thử bằng `node --conditions=react-server --import tsx scripts/test-zalo-desk-polls.ts`.
- Ảnh và video trong tin nhắn, thanh thông tin và kho nhóm dùng chung trình xem trong tab. Ảnh Zalo `.jxl` được hiển thị bằng bản JPEG cùng object (`/jxl/….jxl` → `/jpg/….jpg`) để Firefox không chặn `image/jxl` (Opaque Response Blocking). Bộ giải mã `@jsquash/jxl` chỉ chạy khi bản JPEG lỗi. Nút **Tải về** lấy bản JPEG đó từ CDN.
- Gửi nhiều người trên OA và Desk dùng lần lượt API `reply` hoặc `send` của mỗi hội thoại, với quyền tạo tin hiện hành. Không tự gửi lại khi mất xác nhận.
- Khi thả cảm xúc, `POST /api/zalo-desk/conversations/:id/message-actions` nhận `action: "react"`, ID bản ghi và emoji. Server lấy cặp `msgId` / `cliMsgId` trong hội thoại được cấp quyền. Nếu thiếu mã, giao diện gọi `checkReaction` trước khi mở bảng cảm xúc. Desk tra trích dẫn đã nhận trong hội thoại, tối đa ba trang `old_messages` ngoài thời gian đồng bộ và các tin gần đây (DM qua `preloadConversations`, nhóm qua `getGroupChatHistory`), trích dẫn và lịch sử cảm xúc của phiên Zalo hiện tại. Kết quả tra mã dùng lại tối đa 15 giây trong cùng phiên. Desk cũng nhận cặp mã đích từ sự kiện cảm xúc trực tiếp.
- Desk chỉ bổ sung mã khi khớp mã còn lại trong đúng hội thoại, không đoán theo nội dung hoặc thời gian. Nếu không xác định được cặp mã an toàn cho SDK, `checkReaction` trả `available: false`, giao diện giải thích ngay cạnh tin. Yêu cầu `react` trực tiếp vẫn trả 409 nếu thiếu mã. Tin cũ có thể nằm ngoài dữ liệu Zalo trả về. Desk chỉ hiện emoji sau khi `addReaction` trả ID xác nhận. Kiểm thử bằng `node --conditions=react-server --import tsx scripts/test-zalo-desk-reaction-ids.ts`.
- Sau đăng nhập QR, Desk ưu tiên `tempKey` khi người dùng đã chọn đồng bộ trên điện thoại. Nếu chưa nhận lựa chọn sau 4 giây kể từ `cipher_key`, server gửi một yêu cầu xác nhận. Mở lại tab hoặc khôi phục socket không tự phát yêu cầu mới. Thời gian nghỉ tính từ lần nhập thành công gần nhất theo `ZALO_DESK_PHONE_SYNC_COOLDOWN_MIN` (mặc định 30 phút).
- Nút **Đồng bộ** gọi `POST /api/zalo-desk/accounts/:id/phone-sync` với `force: true` để bỏ thời gian nghỉ. API trả `started` theo kết quả gửi yêu cầu và `reason` nếu chưa gửi được. Lần bấm khi đang đồng bộ trả `in_flight`. Điện thoại cần xác nhận trong 2 phút, đóng gói trong 10 phút. DTO trả `phoneSyncPhase` (`awaiting_confirm` | `packaging` | `importing` | `done` | `declined` | `error`). Sau khi nhập ZDB4.0, Desk ghi `lastPhoneSyncAt` và `lastPhoneSyncInserted`. Tắt bằng `ZALO_DESK_PHONE_SYNC=0`. Giới hạn tệp theo `ZALO_DESK_PHONE_SYNC_MAX_MB` (mặc định 500 MiB, sau giải nén gấp 4 lần). Desk chờ tối đa 10 phút để tải bản sao lưu. Trên VPS Linux cần `/usr/bin/xz` để giải nén tuần tự vào thư mục tạm riêng và dọn sau khi nhập.
- Desk nhập lần lượt từng bản sao lưu, ưu tiên hội thoại có tin mới nhất. Mỗi vòng lấy tối đa 100 tin mỗi hội thoại, tiếp tục đến hết cửa sổ lịch sử. Giới hạn xử lý 25 phút mỗi lượt. Nếu gián đoạn khi nhập, **Đồng bộ lại** trong 10 phút cho phép nhập tiếp một lần từ trang chưa hoàn tất của cùng gói mã hóa còn trong RAM. Đăng xuất hoặc khởi động lại tiến trình sẽ xóa mốc tạm. Tin đã ghi vẫn được giữ.
- Chỉ lưu `phoneSyncFromSeqId` sau khi nhập thành công. Nếu Zalo trả mốc dương trong phạm vi số nguyên an toàn, Desk gửi lại mốc đó qua `fromSeqId` ở lần sau. Khi đổi nick phải xóa mốc. Điện thoại quyết định phạm vi đóng gói, có thể gửi toàn bộ. Khi chuyển tệp thất bại, Desk thử lấy tin gần đây qua Zalo Web tối đa một lần/phút nếu bật đồng bộ lịch sử. Log phân biệt bước đóng gói, tải và nhập, không ghi khóa hay nội dung tin nhắn.
- Sau mỗi `cipher_key`, kể cả khi socket tự kết nối lại, Desk chạy `preloadConversations` cùng hai hàng đợi `old_messages` cho cá nhân và nhóm. Phân trang theo `actionId`, thử lại một lần khi hết thời gian chờ hoặc trang đầu rỗng trong lần đồng bộ đầu tiên. `historySyncedAt` ghi khi xử lý xong cả hai hàng đợi lần đầu, kể cả khi Zalo không trả tin. `lastCatchUpAt` và `lastCatchUpInserted` cập nhật mỗi lần hoàn tất. Cửa sổ nhập tin theo `ZALO_DESK_HISTORY_DAYS` (mặc định 30 ngày) phụ thuộc dữ liệu Zalo cung cấp. Nhóm có thể nhận thêm tin qua `getGroupChatHistory` khi mở hội thoại.
- Desk tải lại danh sách và tin của hội thoại đang mở khi hoàn tất đồng bộ. Tab đang hiển thị kiểm tra trạng thái mỗi 10 giây khi đồng bộ và mỗi 30 giây khi rảnh để dự phòng mất sự kiện Socket.IO. Kiểm thử mô phỏng với Node 22 có `node:sqlite` bằng `node --conditions=react-server --import tsx scripts/test-zalo-desk-sync.ts`.
- Desk kiểm tra trùng theo `(conversationId, zaloMsgId)`. Hai nick có thể lưu cùng mã tin trong hai hội thoại riêng. Khi thiếu mã, chỉ đối chiếu `cliMsgId` trong cùng hội thoại và không ghép hai mã Zalo khác nhau. Listener gọi `removeAllListeners` trước khi đăng ký lại và chuyển sang DISCONNECTED kèm lastError khi nhận `closed`.
- Kill-switch: `ZALO_DESK_HISTORY_SYNC=0` tắt backfill. `GET /api/zalo-desk/realtime-health` → `ioAttached` + `entrypointHint`.
- Conversation list: `GET .../conversations` đọc DB rồi trả ngay. `syncFriends=1` chỉ lần đầu mở nick — đồng bộ bạn + nhóm **nền** (batch), không chặn response. Poll gửi `since` (ISO) để lấy dòng `updatedAt` mới hơn; không gọi Zalo pin API trên poll. Response có `syncedAt`. Sort list đầy đủ: pin, rồi `lastMessageAt desc, id desc`. Khi `q` là số điện thoại, Desk tìm contact đã lưu, đối chiếu số trên danh sách bạn Zalo, rồi gọi `findUser` trên phiên Zalo đang kết nối.
- Desk tính số chưa đọc theo nick Zalo. Chỉ tin đến trực tiếp mới tăng `unreadCount`. Khi tin mới nhất do nick này gửi, kể cả từ điện thoại, bộ đếm về 0. Đồng bộ tin cũ không xóa thông báo của tin đến mới hơn. `peerSeenMsgId` vẫn lấy từ xác nhận của phía nhận.
- Desk lưu `lastPreviewAuthor` cùng `lastPreview` và `lastMessageAt`. Danh sách và Socket.IO trả `previewAuthor` là “Bạn” cho tin gửi đi, tên người gửi cho tin nhóm hoặc `null` cho tin đến cá nhân và tên chưa xác định. Khi lấy được tên từ hồ sơ nhóm, chỉ bổ sung cho tin cuối còn khớp thời điểm.
- Media: inbound parse `content` + `content.params` (hd/rawUrl/href/thumb) → `mediaUrl`; gửi `POST .../send-media` / `send-sticker`. Cron `GET /api/cron/cleanup-zalo-desk-media` (Bearer `CRON_SECRET`) xóa `mediaUrl` cũ hơn `ZALO_DESK_MEDIA_RETENTION_DAYS` (default **60** / ~2 tháng) — **giữ nguyên text**.
- Tin link hiện URL, lời nhắn, tiêu đề, mô tả và tên miền giống Zalo. `parseLink` lưu tiêu đề/mô tả vào `meta.link`. Ảnh xem trước chỉ hiện khi không phải icon liên kết mặc định `feed_thumb_link`. Dòng xem trước hội thoại lấy lời nhắn, nếu không có thì lấy tiêu đề hoặc URL.
- Tin mới `chat.ecard`, vị trí, hình vẽ, danh thiếp, thẻ ngân hàng, `chat.webcontent` và danh sách OA được lưu `mediaType` + `meta` rồi hiện dạng thẻ. Desk không sửa các tin thiệp đã lưu trước đó. Nút trên thiệp gửi sticker gợi ý bằng `sendSticker` khi payload có `stickerId`. Không gửi thiệp, vị trí, hình vẽ hay cuộc gọi vì thư viện không có API tương ứng.
- Trích dẫn lưu trong `meta.quote`. Cảm xúc lưu `ZaloDeskReaction` và đồng bộ từ sự kiện `reaction` / `old_reactions`. Thu hồi đánh dấu `recalled` và giữ dòng tin. `peerSeenMsgId` / `peerDeliveredMsgId` lấy từ `seen_messages` / `delivered_messages`. Mở hội thoại gửi `sendSeenEvent`; tin đến gửi `sendDeliveredEvent`. `POST /api/zalo-desk/conversations/:id/typing` gọi `sendTypingEvent`.
- Sticker picker: `GET /api/zalo-desk/stickers?accountId=` trả catalog bộ sticker Zalo. Khi `getStickerCategoriesV2` trả `data` rỗng, Desk lấy danh sách đầy đủ từ `dataUrl` (`getAllCate` trên `zalo-api.zadn.vn`), rồi gộp `exCateIds` và bộ đã cài; bộ đã cài xếp trước. `&cateId=` trả mọi sticker trong bộ (tối đa 240). `&q=` tìm theo từ khóa (tối đa 48). `&keywords=1` trả bộ từ khóa gợi ý sticker khi gõ tin. Ảnh dùng URL CDN Zalo; cache trong tiến trình 30 phút. Request Zalo/CDN có timeout.
- Gửi tin văn bản: `POST /api/zalo-desk/conversations/:id/send` nhận `text`, `mentions`, `quote` và `styles` đã kiểm tra Zod. Mỗi style gồm `start`, `len`, `st` (`b`/`i`/`u`/`s`, màu `c_*`, cỡ `f_13`/`f_18`, list `lst_1`/`lst_2`, thụt lề `ind_$`). Server gửi `msg` + `styles` qua zca-js, không gửi HTML. Style đến được lưu trong `meta.styles` khi payload Zalo có `textProperties`/`propertyExt`. Tin dài hơn khoảng 3000 ký tự được chia thành nhiều tin liên tiếp giống Zalo gốc, ưu tiên ngắt ở đoạn, dòng hoặc khoảng trắng và không cắt giữa mention. Trích dẫn chỉ gắn vào tin đầu. Phản hồi trả `messages` theo thứ tự đã gửi. Trần một lần gửi là 30000 ký tự.

---

## 8c. WeWIN Agent

- `/wewin-agent`: sidebar ngay dưới vị trí Zalo; mặc định ACA, MARKETING, OFFICE (Sale), ADMIN. ADMIN có thể cấp thêm từng GPT/Telegram/Claude/Gemini cho mọi vai trò panel. Tab chọn bằng `?tab=telegram|gpt|claude|gemini`.
- Server lọc team theo quyền `agent.ACA`/`agent.MARKETING`/`agent.SALE` trước khi render. Mặc định ACA → ACA, MARKETING → Marketing, OFFICE → Sale; ADMIN xem cả ba. Không gửi link GPT chưa được cấp vào HTML/RSC.
- `WEWIN_AGENT_TELEGRAM_URL`: link HTTPS `t.me/<bot_username>`, mặc định ACA/ADMIN; có thể cấp thêm `agent.telegram`.
- `WEWIN_AGENT_ACA_CHATGPT_URL`, `WEWIN_AGENT_MARKETING_CHATGPT_URL`, `WEWIN_AGENT_SALE_CHATGPT_URL`: link custom GPT HTTPS `chatgpt.com/g/g-…` (hoặc `chat.openai.com/g/g-…`). Thiếu/sai URL thì hiện chờ cấu hình.
- Cùng một GPT cho mỗi team; người dùng mở bằng tài khoản ChatGPT cá nhân và trò chuyện riêng. Panel không lưu hoặc chia sẻ lịch sử chat. Quyền truy cập GPT ở phía ChatGPT cần được chủ GPT cấu hình riêng.
- `agent.claude` / `agent.gemini`: mặc định cùng nhóm WeWIN Agent. Mở `https://claude.ai/` và `https://gemini.google.com/app` trên tab trình duyệt mới; mỗi người đăng nhập tài khoản Claude/Gemini của mình. Hai site này gửi `X-Frame-Options` / `frame-ancestors` nên không nhúng iframe. Panel không lưu phiên đăng nhập Claude/Gemini.
- Role MARKETING có trong Prisma enum, form tạo/sửa/lọc tài khoản, phiên đăng nhập và danh bạ HR. Mặc định không có Zalo/Sale Pipeline/Contracts/Tài khoản; có thể được ADMIN cấp thêm quyền xem.
- Migrations: `20261216090000_zalo_desk_campus_access` thêm index Desk; `20261216100000_add_marketing_role` bổ sung enum MARKETING. Chạy `prisma migrate deploy` trước khi tạo/chuyển tài khoản Marketing.
- Kiểm thử: `node --conditions=react-server --import tsx scripts/test-wewin-agent.ts`.

## 8d. Contracts → Tư vấn luật và hợp đồng

- Tư vấn pháp luật độc lập (gồm lao động, giấy phép, giáo dục, hóa đơn, thuế, bảo vệ dữ liệu…) và hợp đồng. Với câu hỏi hỗn hợp, chỉ xử lý phần luật và hợp đồng. Khi thiếu dữ kiện quan trọng, hỏi lại tối đa 3 câu trọng tâm.
- Luôn yêu cầu Claude chủ động phản biện, đọc chéo hồ sơ và nêu rủi ro có căn cứ ngoài câu hỏi hẹp. Ưu tiên cảnh báo nghiêm trọng trước khi ký, đặt cọc hay thanh toán. Nêu vị trí hoặc dữ kiện, hậu quả đối với WeWIN và đề xuất sửa hoặc kiểm tra. Phân biệt thông tin thiếu trong trích đoạn với thiếu sót của toàn bộ hồ sơ.
- Claude phân loại theo ngữ cảnh trong cùng lần gọi API. Máy chủ chỉ hiển thị phản hồi bắt đầu bằng nhãn `[[PHAP_LY]]` sau khi bỏ nhãn. Nhãn `[[NGOAI_PHAM_VI]]` trả `422 LEGAL_OUT_OF_SCOPE`, không chuyển tiếp nội dung hay nguồn. Thiếu nhãn hợp lệ trả `502 LEGAL_NO_ANSWER`. Việc phân loại và phát hiện rủi ro phụ thuộc vào mô hình, câu hỏi ngoài phạm vi vẫn có thể phát sinh phí API.

- `/contracts?tab=legal` và `POST /api/contracts/legal` dùng quyền `contracts.legal`, mặc định cho ADMIN, OFFICE và ACCOUNTANT. Quản trị viên có thể cấp hoặc thu hồi riêng từng tài khoản. Mỗi lần gửi đều kiểm tra quyền. Không thay đổi dữ liệu hợp đồng.
- Đặt `ANTHROPIC_API_KEY` ở máy chủ rồi khởi động lại ứng dụng. `CONTRACTS_LEGAL_MODEL` mặc định là `claude-opus-5-6`. Thiếu khóa thì giao diện khóa gửi. API tính phí theo sử dụng. Đặt hạn mức chi tiêu tại Anthropic. Kiểm tra reverse proxy cho phép body 32 MiB và thời gian chờ trên 90 giây cho route này.
- Nhận `multipart/form-data` (`payload` JSON + danh sách `files`) hoặc JSON gồm `question`, `history` (cặp `question`, `answer`), `search` và tùy chọn `attachment`/`attachments` (`turn` tính từ 0, `data` base64). Tối đa 12 lượt, 16.000 ký tự/câu hỏi, 60.000 ký tự hội thoại cộng dồn và tối đa 20 tệp trong một cuộc trò chuyện. Chat nhận mọi loại tệp. Một lần dán hoặc thả nhận nhiều tệp cùng lúc, và dán lại cùng một ảnh sẽ thêm bản đính kèm mới. Ảnh PNG/JPG/WebP/GIF gửi thẳng cho Claude; ảnh trình duyệt mở được thì chuyển sang PNG trước khi gửi. PDF gửi dạng tài liệu. DOCX, XLSX, PPTX và tệp văn bản được trích nội dung. Định dạng không đọc được vẫn được nhận và gửi kèm mô tả tên, loại, dung lượng. Ảnh Claude tối đa khoảng 7,5 MiB để bản base64 không vượt 10 MiB của Claude API, cạnh ảnh tối đa 8.000 px; tệp khác tối đa 20 MiB; tổng 20 MiB và 80.000 ký tự văn bản trích xuất. Mô hình mặc định `claude-opus-5-6` có cửa sổ 1 triệu token; giới hạn 20 tệp bám mức 20 tệp mỗi tin của claude.ai và giữ ảnh trong ngưỡng kích thước đầy đủ của Claude. Mỗi lượt gửi lại văn bản hội thoại và tệp cho [Anthropic Messages API](https://platform.claude.com/docs/en/api/messages/create). Chỉ dùng dữ liệu được phép chia sẻ. Panel chỉ giữ hội thoại trong bộ nhớ của trang, không ghi DB, localStorage hay log nội dung. Chính sách dữ liệu của Anthropic áp dụng riêng.
- Tra cứu web mặc định tắt. Khi bật, [Web Search](https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-search-tool) cần được phép trên tài khoản Anthropic. Claude có thể thực hiện tối đa 3 truy vấn/lượt trên các miền được liệt kê trong `legal-service.ts`. Chỉ hiển thị liên kết HTTPS từ trích dẫn của công cụ. Người dùng cần kiểm tra nguồn và hiệu lực trước khi áp dụng.
- Phản hồi `{ answer, sources, incomplete }`, lỗi `{ code }`, `private, no-store`. Không tự thử lại. Giới hạn theo tài khoản trên từng tiến trình là 6 yêu cầu/phút và 40 yêu cầu/giờ, timeout 90 giây.
- Chạy `node --conditions=react-server --import tsx scripts/test-contracts-legal.ts` để kiểm thử với phiên và Anthropic mô phỏng.

#### Ngữ cảnh LEGAL DEPARTMENT

Dùng [mẫu bối cảnh pháp lý và hợp đồng](./contracts-context-template.md) để chuẩn bị quy tắc và tài liệu dùng chung. Giữ thông tin từng vụ việc trong cuộc trò chuyện tương ứng.

Tạo một thư mục riêng bên ngoài mã nguồn và thư mục phục vụ web. Chỉ cấp quyền đọc cho tiến trình ứng dụng. Chép các tài liệu đã duyệt để chia sẻ với người dùng và gửi tới Anthropic. Đặt tệp `context.json` UTF-8 cùng thư mục. Ví dụ cấu trúc:

```json
{
  "instructions": "Khi phân tích, phân biệt quy trình nội bộ với yêu cầu pháp luật.",
  "documents": ["quy-trinh.md", "mau-hop-dong.pdf"]
}
```

- Thay ví dụ bằng hướng dẫn nghiệp vụ đã duyệt và tên tệp thật. Nguồn có thể là các tệp đã xuất từ mục Ngữ cảnh của Claude. Không tự đồng bộ tài khoản, plugin, luồng trò chuyện hay thư mục Claude Desktop. Không đặt bí mật trong hướng dẫn. Xem người có quyền dùng kho như người có thể đọc nội dung của kho qua câu trả lời.
- Đặt `CONTRACTS_LEGAL_CONTEXT_DIR` bằng đường dẫn tuyệt đối tại máy chủ chạy ứng dụng và `CONTRACTS_LEGAL_CONTEXT_USER_IDS` bằng danh sách `AdminUser.id` phân cách bằng dấu phẩy. Khởi động lại sau khi thay đổi biến môi trường. Mỗi môi trường dùng ID của chính môi trường đó. Quyền `contracts.legal` vẫn bắt buộc. Ngoài danh sách hoặc khi danh sách trống, trợ lý chỉ nhận dữ liệu cuộc trò chuyện hiện tại và hướng dẫn chung.
- Hướng dẫn tối đa 12.000 ký tự, tối đa 12 tệp cùng thư mục, tổng 8 MiB. Văn bản UTF-8 `.md` và `.txt` cộng lại tối đa 80.000 ký tự, mỗi PDF tối đa 4 MiB. Cần có hướng dẫn hoặc ít nhất một tài liệu. Dùng bản trích đã duyệt nếu tài liệu quá dài. Không tự đọc tệp ngoài danh sách, liên kết tượng trưng hay thư mục con.
- Máy chủ đọc lại các nguồn mỗi lượt, gửi một bản của mỗi tài liệu trong yêu cầu tới Claude. Chi phí đầu vào tăng theo lượng tài liệu. Tệp lỗi hoặc thiếu với tài khoản đã chỉ định trả `503 LEGAL_CONTEXT_UNAVAILABLE` trước khi gọi Claude. Phản hồi thành công có thể kèm `context: { documents, hasInstructions }` với tên tệp và trạng thái hướng dẫn, không trả nguyên văn nội dung nguồn trong metadata. Danh sách này thể hiện tài liệu đã gửi, không xác nhận Claude đã dùng mọi tệp để kết luận.

### Class Web chỉ đọc phía server

Migration bổ sung 20261218180000_class_read_cache: lastReadAt lưu mốc bản đọc tốt, readIssue/readFailures/retryReadAt tách lỗi đọc khỏi phát hành. Khi lỗi nguồn, chỉ READ_ONLY có thể hiển thị bản cũ sau khi kiểm tra lại quyền, mã lớp, file và roster. Không dùng bản cũ để ghi. invalidAssignment ẩn lớp ngay; riêng lỗi mở file chung của V2 giữ mốc đọc tốt nhưng chỉ cho dùng sau khi đối chiếu lại danh mục và phân công. Lỗi xác minh rõ ràng xóa mốc, giữ lớp ngoài danh sách trong lúc RECHECK cho tới khi đọc lại thành công hoặc khởi động đã xác minh (không phục hồi bản cũ). Tác vụ READ mất phản hồi cũng chịu lịch thử lại 5/15/60 phút, độc lập với thời hạn ưu tiên lớp đang mở.

GET /api/my-classes bổ sung rank, start, end, lastDay, needsCheck, readState, validUntil; chi tiết trả days, accessUntil, retryAt và số đã xác nhận. Trạng thái đọc suy ra từ lần đọc, lỗi và tác vụ đang chạy. GET /api/my-classes/:id/history?section=calendar trả các ngày có dữ liệu lưu, thêm day=YYYY-MM-DD để lấy điểm danh/Daily/báo bài và roster kỳ cũ. section=feedback dùng period là ID bản phát hành kiểm tra của đúng lớp; chỉ trả nhận xét H/I của bản đó. Không dùng Feedback hiện tại cho quá khứ. Mọi yêu cầu phải qua access, không cache chung.

POST /api/internal/class-web/pilot: ký action pilot, gửi scope là danh sách mã lớp. Với bootstrap:true phải đủ lớp có phân công và READ_ONLY. Sai ID nguồn hủy giao dịch khởi động. Lượt định kỳ chỉ thu hồi lớp vắng hoặc không xác minh được trong scope. Action sync dành cho ALL, thay toàn cơ sở. Khi một lớp đổi file, server trả mã trong rejected, giữ ID cũ để đối soát và vẫn làm mới các lớp hợp lệ. Không nhận lô ALL không rỗng mà không xác minh được lớp nào.

Pilot gửi scope trong claim và result. Server chỉ chọn lớp active có observedAt trùng directoryAt của lần đồng bộ thành công mới nhất dưới khóa cơ sở, đúng chế độ và trong phạm vi yêu cầu. Mã lease là chuỗi không trong suốt gắn với lần đồng bộ này: gửi lại nguyên vẹn. Phản hồi của lượt trước bị từ chối 409, không được tự phát lại thao tác ghi/gửi. Chờ hết tác vụ đang chạy trước khi chuyển cấu hình hoặc cập nhật server. Cập nhật server trước Connector; không thử lại bằng sync nếu pilot lỗi.

`CLASS_WEB_MAX_MODE=READ_ONLY` là giới hạn server, mặc định đóng khi thiếu/sai cấu hình. API Connector từ chối mode WRITE/SEND và kết quả tác vụ vượt giới hạn. API lớp chặn các mutation và DTO trả quyền hiệu lực tương ứng. Khóa Connector mới tách riêng với khóa Academic/SSO; danh mục và học viên production lấy từ snapshot Academic hiện có. Không nạp dữ liệu mẫu khi triển khai production. Không đổi luồng đồng bộ hay hệ thống gửi cũ.

## 9. Anti-patterns (cấm)

- `findMany` list không `select` / không `take` trên bảng lớn.
- N+1: `await prisma.*` trong vòng lặp thay vì `in` / `createMany` / `$transaction([...])`.
- Query Prisma nặng trong `layout.tsx` hoặc shared shell mỗi soft-nav.
- `structuredClone` / deep clone catalog lớn trên hot path.
- `$queryRawUnsafe` với input người dùng.
- Import Prisma / `server-only` vào `"use client"`.
- Bịa số benchmark trong báo cáo PR/task.

---

## 10. Kiểm tra trước khi merge thay đổi data/API

1. Schema/index đã khớp query mới chưa?
2. DTO có field nhạy cảm hoặc JSON thừa không?
3. Guard + Zod + `Cache-Control` đúng chưa?
4. Outbound có timeout chưa?
5. `npm run typecheck` (+ `db:migrate` / `db:deploy` nếu có migration).
### Sale Pipeline: lớp cần bổ sung

`GET /api/admin/sale-pipeline/low-enrollment` dùng `requireSalePipelineApi`, chỉ đọc hai bản directory ACA mới nhất. Loại tên chứa Tutor, lớp chưa xác minh và lớp từ 5 học viên. Không trả roster, ID file hay kết quả học tập. Nhóm 0 cần xác minh (thiếu mã, chưa bắt đầu...); nếu nguồn thiếu thì không suy ra sĩ số. Chạy `node --import tsx --test docs/sale-pipeline/test-low-enrollment.ts`.


Kiểm thử phân quyền Desk/WeWIN Agent và thu hồi realtime khi đổi cơ sở: `node --conditions=react-server --import tsx scripts/test-zalo-desk-access.ts`.

### Workspace: lịch công việc và xác nhận hoàn thành

- Form công việc chọn nhiều phòng ban HR để thông báo cho nhân sự đang hoạt động của các phòng ban đó. Danh sách người thực hiện vẫn chọn riêng ở Nhân sự phụ trách; người chỉ nhận thông báo được xem công việc nhưng không được báo hoàn thành. Không dùng checkbox phòng ban để lọc dự án, công việc cha hoặc danh sách nhân sự. Email gửi tới hợp của người phụ trách và người nhận thông báo, loại trùng, ghi hàng đợi trong cùng transaction. `notificationEmails` chốt danh sách nhận tại lần lưu công việc, có GIN index cho thông báo cá nhân.
- `dueTime` tùy chọn theo giờ Việt Nam; để trống là 23:59:59.999 của `dueDate`. Kanban tự tính `todo` trước ngày bắt đầu, `doing` từ ngày bắt đầu đến deadline, `blocked` sau deadline, `done` khi admin đã xác nhận. API từ chối đổi trạng thái thủ công.
- Một người được giao báo hoàn thành sẽ ghi `submittedAt` cho cả công việc và tạo yêu cầu email admin. Chỉ admin Workspace có quyền cập nhật mới được xác nhận lần tiếp theo để chuyển sang `done`. Trong thời gian chờ duyệt, lấy `submittedAt` để xét trễ hạn; giờ admin duyệt không ảnh hưởng kết quả đúng hạn. UI cảnh báo rõ phạm vi toàn bộ người được giao trước khi báo hoàn thành.
- Email yêu cầu duyệt dùng bản ghi `WorkspaceTaskCompletion` làm hàng đợi bền vững, có lease, idempotency key theo sự kiện/người nhận, backoff và tối đa 5 lần thử. Gửi ngoài transaction bởi worker 15 giây hiện có. Job lỗi giữ lại với `mailSendAt` năm 9999 để kiểm tra; reset `mailAttempts`/`mailSendAt` khi cần thử lại. Không gửi lại email cho các sự kiện hoàn thành cũ khi migrate.
- Migration: `20261218130000_workspace_task_workflow`. Chạy `prisma migrate deploy` và `prisma generate` trước khi dùng phiên bản mới. Kiểm thử lịch/validation: `npx tsx scripts/test-workspace-task-workflow.ts`. Kiểm thử quyền nhận thông báo/báo hoàn thành/duyệt và ghi đồng thời (mock DB, không gửi email): `node --conditions=react-server --import tsx scripts/test-workspace-completion.ts`.
