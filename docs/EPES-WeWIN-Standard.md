# EPES — WeWIN Engineering & Performance Standard

**Phạm vi áp dụng:** Hệ sinh thái dự án WeWIN (Next.js · React · TypeScript · Tailwind CSS · PostgreSQL / Prisma)  
**Hạ tầng mục tiêu (AdminPanel):** Superdata VPS (PM2 + Nginx + PostgreSQL local). Các sản phẩm WeWIN khác có thể dùng serverless / managed Postgres / worker riêng — xem §7.  
**Đối tượng:** Kỹ sư phần mềm & AI Coding Agents (Cursor, Antigravity, Claude, Codex)  
**Mức quy chuẩn:** `MUST` (bắt buộc) · `SHOULD` (khuyến nghị mặc định) · `MAY` (tùy workload)

> Tài liệu này hợp nhất tính thực chiến về code/query của **EPES v1.0**, tư duy hệ thống & an toàn vận hành của **EPES v2.0**, và các bài học hiệu năng thực tế trong hệ sinh thái **WeWIN** (Fluid Active CPU, soft-navigation, thin shell, worker bất đồng bộ, multi-product SSO).

---

## 1. Thứ tự ưu tiên & Nguyên tắc cốt lõi

### 1.1 Thứ tự ưu tiên kỹ thuật (bất biến)

1. **Correctness & Data Integrity** — Dữ liệu, phân quyền, điểm số, giao dịch không bao giờ được sai.
2. **Security & Isolation** — Không rò rỉ dữ liệu giữa user, role, hoặc tenant; không lộ secret.
3. **Reliability & Recoverability** — Chịu lỗi, có timeout/retry an toàn, migration/rollback được.
4. **User-Perceived Performance** — Phản hồi giao diện, điều hướng (soft-nav), thời gian tải thực tế.
5. **Scalability & Cost Efficiency** — Kiểm soát CPU (server process / serverless nếu có), DB I/O & connection pool, chi phí API trả phí.
6. **Maintainability & Shipping Speed** — Code gọn, dễ đọc, không over-engineer.

> Quy tắc cứng: **Ưu tiên thấp hơn KHÔNG ĐƯỢC âm thầm làm hỏng ưu tiên cao hơn.** Không đánh đổi phân quyền hay tính đúng đắn của dữ liệu để lấy vài mili-giây.

### 1.2 Nguyên tắc tối ưu

- **Đo trước khi tối ưu:** Không tối ưu mù quáng hoặc thêm trick phức tạp khi chưa xác định nút thắt.
- **Version discipline:** Luôn kiểm tra phiên bản thực tế trong `package.json` (`next`, `react`, `tailwindcss`, `prisma`, `node`) trước khi áp dụng API hoặc hành vi cache mới. Không tự suy diễn caching semantics giữa các major version Next.js.
- **Tránh over-engineering:** Bắt đầu từ modular monolith sạch sẽ; chỉ tách microservice, Redis hoặc worker riêng khi có bài toán chịu tải/long-running job thực tế (như worker chấm audio/AI).

---

## 2. Kiến trúc ứng dụng & Phân lớp

### 2.1 Cấu trúc thực dụng

Ưu tiên cấu trúc rõ ranh giới theo tính năng, thích ứng với repo hiện tại (không tạo thư mục rỗng chỉ để hợp template):

```text
src/
├── app/              # App Router pages, layouts, Route Handlers (mỏng)
├── components/       # UI components theo feature + components/ui dùng chung
├── hooks/            # Client hooks
├── lib/              # Services, validation schemas, auth guards, db client, utils
├── server/           # Module thuần server / tích hợp nội bộ (khi cần tách riêng)
└── types/            # Shared TypeScript contracts (khi không đặt cạnh feature)
```

### 2.2 Quy tắc phụ thuộc (Dependency Rules)

`MUST`:
- **Route Handler & `page.tsx` phải mỏng:** Nhận request → xác thực/phân quyền → validate input → gọi service → trả DTO/render UI. Không nhồi logic nghiệp vụ hay query Prisma dài trực tiếp vào component hoặc route file.
- **Bảo vệ ranh giới server:** Mọi module chạm DB, `process.env` secret, file system hoặc SDK server-only phải đánh dấu `import "server-only";`. Client Component **tuyệt đối không** import module server.
- **DTO tường minh:** Không serialize thẳng raw ORM row ra browser khi có field nhạy cảm (`passwordHash`, ciphertext, token nội bộ) hoặc payload JSON khổng lồ không dùng tới.
- **Server là nguồn chân lý cho phân quyền:** `userId`, `role`, `tenantId` phải lấy từ verified server session (`getSessionUser()`), không bao giờ tin giá trị client gửi trong body/query.

---

## 3. Next.js, React & Soft Navigation

### 3.1 Server Components & Client Boundary

`MUST`:
- Mặc định dùng **React Server Components (RSC)** trong App Router.
- Chỉ thêm `"use client"` ở nhánh lá nhỏ nhất cần state, event hoặc browser API. Không gắn `"use client"` lên cả root layout hay toàn bộ page wrapper nếu không bắt buộc.
- Server Component cần dữ liệu nội bộ thì **gọi thẳng service/repository**, không tự `fetch()` vòng qua Route Handler HTTP của chính mình.

```tsx
// ✅ GOOD: Server Component gọi thẳng service, chỉ tách phần tương tác thành Client
export default async function ProductsPage() {
  const items = await productService.listLean();
  return (
    <>
      <ProductFilters /> {/* "use client" */}
      <ProductTable items={items} />
    </>
  );
}
```

### 3.2 Thin Shell & Soft-Navigation Speed (Bài học thực chiến WeWIN)

Một trong những nguyên nhân lớn nhất gây chậm web và spike CPU serverless là **chặn điều hướng trong Layout / Shell dùng chung**:

- `MUST NOT` gọi các query Prisma nặng, lấy ranking, hoặc check nhiều bảng DB ngay trong root `layout.tsx` hoặc shared shell cho mọi lần chuyển trang.
- **Public / Catalog pages:** Ưu tiên Static Rendering hoặc ISR (`export const revalidate = ...`) kết hợp `unstable_cache` / HTTP `Cache-Control` (`s-maxage`, `stale-while-revalidate`). Phần dữ liệu cá nhân hóa (user menu, thông báo, tiến độ) tải qua API gọn hoặc `Suspense` tách riêng.
- **Admin / Authenticated SPA panels:** Giữ shell nhẹ, dùng cơ chế **client-side TTL cache + in-flight request deduplication** (như `cachedFetch` trong `src/lib/client-cache.ts`) và **invalidate có chọn lọc** sau mutation để chuyển tab gần như tức thì, tránh bắn lặp lại cùng một API.
- **Polling discipline:** Không poll API liên tục ở chu kỳ dày (`<= 2s`). Nếu chưa dùng Realtime/WebSocket, giữ khoảng cách hợp lý (`>= 10s–30s`) và chỉ poll khi tab đang visible.

### 3.3 Data Fetching & Streaming

`MUST`:
- Fetch các nguồn độc lập song song bằng `Promise.all` (hoặc `Promise.allSettled` nếu một nguồn phụ được phép fail mềm như BFF dashboard tổng hợp nhiều sản phẩm).
- Chỉ dùng tuần tự (`await A` rồi `await B`) khi B thực sự phụ thuộc kết quả của A.
- Dùng `<Suspense>` + streaming để phần dữ liệu chậm (thống kê tổng hợp, lịch sử dài) không khóa toàn bộ màn hình.

### 3.4 React Rendering, Danh sách & Memoization

`MUST`:
- Dùng `key` ổn định theo ID nghiệp vụ, không dùng array `index` cho danh sách có thêm/xóa/sắp xếp.
- Đặt state gần nơi sử dụng nhất; tránh đưa UI state cục bộ lên Context toàn cục khiến cả cây component re-render.
- **Không rải `React.memo`, `useMemo`, `useCallback` máy móc.** Chỉ dùng khi profiler cho thấy re-render hoặc tính toán thật sự đắt (hoặc tuân theo cấu hình React Compiler nếu dự án bật).
- **Danh sách & bảng lớn:** Luôn giới hạn kích thước ở server (pagination + `take` tối đa). Chỉ dùng virtualization (`tanstack/react-virtual`, v.v.) khi số DOM node thực tế gây giật đã đo được.

### 3.5 Assets, Fonts & Bundle

`MUST`:
- Ảnh dùng `next/image` với `width`/`height` hoặc `aspect-ratio` cố định để tránh CLS. Ảnh LCP trên màn hình đầu **không lazy-load** (`priority` khi cần); media bên dưới mới lazy-load.
- Font dùng `next/font` (chỉ nạp subset và weight cần thiết, vd `latin`, `vietnamese`).
- Lazy-load các module nặng không cần ở lượt render đầu (biểu đồ, rich text editor, modal phức tạp) bằng `next/dynamic`.
- **Media nặng (audio, video, ảnh user upload):** Lưu và phát qua CDN / Object Storage (Cloudflare R2, S3, tương đương), không nhồi vào git/deploy bundle hay stream qua Next.js server nếu không cần kiểm soát quyền từng byte.

---

## 4. Tailwind CSS & Browser Rendering

`MUST`:
- Dùng class đầy đủ để Tailwind scanner nhận diện tĩnh. **Cấm ghép chuỗi động nửa vời:**

```tsx
// ❌ BAD: Tailwind sẽ purge mất class khi build production
<span className={`bg-${statusColor}-500`} />

// ✅ GOOD: Map sang chuỗi class hoàn chỉnh
const badgeStyle = {
  active: "bg-emerald-500 text-white",
  pending: "bg-amber-500 text-zinc-950",
  error: "bg-rose-500 text-white",
} as const;
<span className={badgeStyle[status]} />
```

- Tái sử dụng design tokens (`globals.css` / `@theme inline`) của từng sản phẩm; không phát minh bảng màu rời rạc hoặc lạm dụng arbitrary values `[...]` bừa bãi.
- Nếu dự án quy định **light-only** (ví dụ `WeWin-AdminPanel`, `wewin-ielts`), **không dùng prefix `dark:`** để tránh vỡ giao diện trên thiết bị bật Dark Mode OS.
- Animation ưu tiên `transform` và `opacity`; tránh animate các thuộc tính gây layout thrash (`width`, `height`, `top`, `left`), hạn chế `backdrop-blur` diện tích lớn trên mobile yếu, và tôn trọng `prefers-reduced-motion`.

---

## 5. PostgreSQL & Prisma Performance

### 5.1 Thiết kế Schema & Truy vấn (Lean Query Rule)

`MUST`:
- **Lean `select` trên mọi đường đọc danh sách/dashboard/ranking:** Chỉ lấy đúng các cột UI cần. Tuyệt đối tránh đọc cả row chứa JSON khổng lồ (`payload`, `content`, `slides`, `transcript`) hoặc thông tin nhạy cảm (`passwordHash`, token) khi chỉ hiển thị bảng tóm tắt.
- **Cấm `structuredClone` dữ liệu lớn trên hot path** (ví dụ cache catalog/test lớn): dùng immutable data hoặc shallow copy (`.slice()`), tránh tốn CPU Node không cần thiết.
- **Không N+1 query:** Dùng nested `select`/`include` hợp lý, `findMany({ where: { id: { in } } })`, hoặc `createMany` cho batch insert thay vì loop `await prisma.x.create(...)`.
- **Không lọc/sắp xếp tập lớn trong RAM:** Đẩy `where`, `orderBy`, `take` xuống PostgreSQL.
- **Raw SQL:** Chỉ dùng `prisma.$queryRaw` (tagged template tham số hóa); **cấm** `$queryRawUnsafe` với input người dùng.

### 5.2 Chiến lược Index & `EXPLAIN`

`MUST`:
- Mọi query mới trên bảng sẽ lớn (`Attempt`, `AuditLog`, `Snapshot`, `Ticket`, `Task`, `User`...) có `where` / `orderBy` / `distinct` **phải được rà và bổ sung `@@index` trong cùng PR/task**.
- **Thứ tự cột trong Composite Index:** **`equality → range / null → sort`**.
  - Ví dụ truy vấn `WHERE userId = $1 AND status = 'OPEN' ORDER BY createdAt DESC` → `@@index([userId, status, createdAt])`.
- Dùng đúng loại index: B-tree cho equality/range/sort; GIN cho `JSONB` / full-text; Partial index cho tập con ổn định (vd `WHERE deleted_at IS NULL`).
- **Chẩn đoán bằng `EXPLAIN (ANALYZE, BUFFERS)`** trước khi tối ưu query chậm:
  - So sánh `actual rows` vs `estimated rows`, kiểm tra `Buffers: shared read/hit`, `Sort Method: external merge Disk`.
  - Lưu ý: `EXPLAIN ANALYZE` **thực thi thật** câu lệnh (bọc trong `BEGIN; ... ROLLBACK;` nếu là write), và `Seq Scan` trên bảng nhỏ vài trăm dòng thường tối ưu hơn Index Scan — đừng tạo index "phòng hờ" vô tội vạ gây chậm `INSERT`/`UPDATE`.

### 5.3 Pagination

- **Feed sâu / dữ liệu biến động liên tục:** Ưu tiên **keyset (cursor) pagination** với tie-breaker duy nhất:
  ```sql
  WHERE tenant_id = $1 AND (created_at, id) < ($2, $3)
  ORDER BY created_at DESC, id DESC LIMIT 50;
  ```
- **Bảng Admin cần nhảy trang theo số:** Offset pagination (`skip`/`take`) chấp nhận được nhưng `MUST` chặn `take` tối đa (vd `<= 100`).

### 5.4 Transactions, Connection Budget & PgBouncer

`MUST`:
- **Giữ DB transaction thật ngắn:** Không bao giờ gọi API bên ngoài (OpenAI, Google Drive, webhook, email) khi đang mở `$transaction`.
- Tái sử dụng PrismaClient singleton (`globalForPrisma`); tuyệt đối không `new PrismaClient()` theo từng request.
- **Tính tổng connection budget:** Tổng kết nối từ `Web instances + Cron + Background Workers + Migrations` phải nhỏ hơn `max_connections` của Postgres (trên VPS AdminPanel: Postgres local, giữ headroom cho backup/admin).
- Khi đi qua pooler (PgBouncer transaction mode / managed pooler): lưu ý giới hạn về prepared statements, session-level `SET`, temp tables, advisory locks; cấu hình connection string (`pgbouncer=true` / `DIRECT_URL` cho migration) đúng tài liệu Prisma.

### 5.5 Migrations An Toàn (Từ EPES v2.0)

`MUST`:
- Mọi thay đổi schema lên production đi qua **migration có kiểm soát (`prisma migrate deploy`)**; **không sửa tay file migration đã chạy ở production**, hãy tạo migration mới. `db push` chỉ dùng thử nghiệm local.
- **Thay đổi có rủi ro khóa bảng / mất dữ liệu (đổi tên cột, thêm `NOT NULL`, đổi kiểu dữ liệu):** Áp dụng mẫu **Expand → Backfill → Contract**:
  1. *Expand:* Thêm cột mới nullable (hoặc bảng mới), giữ tương thích code cũ.
  2. *Backfill:* Chạy script idempotent theo batch nhỏ trong `scripts/`.
  3. *Contract:* Chuyển code đọc/ghi cột mới, sau đó mới đặt `NOT NULL` hoặc xóa cột cũ ở đợt sau.
- Thêm index trên bảng production lớn: cân nhắc `CREATE INDEX CONCURRENTLY` (lưu ý chạy ngoài transaction block).

---

## 6. API, Caching, Resilience & Background Jobs

### 6.1 API Contracts & Security Headers

`MUST`:
- Validate toàn bộ payload/query ở ranh giới server (dùng **Zod**), kể cả khi client đã validate.
- Trả lỗi nhất quán `{ code: "SCREAMING_CODE", message?, fields? }` với HTTP status đúng (`400/401/403/404/409/429/500`). **Không** trả stack trace, SQL query hay chi tiết hạ tầng ra client.
- Mọi API trả dữ liệu riêng tư/admin/auth phải gắn `Cache-Control: private, no-store`.
- Endpoint nhạy cảm / tốn tài nguyên (login, AI, upload, webhook public) phải có rate limit + xác thực signature/secret dùng `timingSafeEqual`.

### 6.2 Chính sách Cache 5 Điểm

Trước khi bật bất kỳ lớp cache nào (Next.js `unstable_cache`, HTTP CDN, in-memory, Redis), phải xác định rõ:
1. **Owner & Scope:** Dữ liệu của ai? Dùng chung hay theo user/role/tenant?
2. **Cache Key Dimensions:** Phải nhúng đủ chiều phân tách (`tenantId`, `userId`, `role`, `locale`) — **cấm cache dữ liệu riêng tư vào key dùng chung**.
3. **TTL / Freshness:** Sống bao lâu? Có dùng `stale-while-revalidate` không?
4. **Invalidation Path:** Mutation nào cần gọi `revalidateTag` / `revalidatePath` / xóa cache?
5. **Failure & Stampede:** Nếu cache miss đồng loạt hoặc cache down, fallback thế nào (in-flight dedup, jitter TTL)?

### 6.3 Timeout Budgets & Retries

`MUST`:
- Mọi request ra ngoài (`fetch` sang product hub BFF, Google Drive, OpenAI, Zalo, webhook) phải có **`AbortSignal.timeout(...)` / timeout tường minh**. Không để một dịch vụ con treo làm treo toàn bộ request handler.
- Chỉ retry khi lỗi mang tính tạm thời (`5xx`, timeout, network) trên thao tác **idempotent**, với **exponential backoff + jitter** và số lần thử giới hạn (vd tối đa 2–3 lần). Không retry lỗi `400/401/403/404`. Tránh retry chồng nhiều lớp (client retry x BFF retry x DB retry).

### 6.4 Background Jobs & Webhooks (Đặc biệt quan trọng cho VSTEP AI Grading / Sync / Cron)

`MUST`:
- Việc chạy dài hoặc không được phép mất (chấm Writing/Speaking, xử lý webhook thanh toán, đồng bộ Drive, gửi mail/nhắc học hàng loạt) **không dùng fire-and-forget trong process serverless**. Phải đẩy sang **durable job / queue table trong DB / QStash / dedicated worker**.
- Job & Webhook phải **idempotent** (dùng idempotency key hoặc unique constraint như webhook event ID / attempt stage) và lưu checkpoint để retry an toàn mà không nhân đôi kết quả hoặc mất dữ liệu đã xử lý.
- Giới hạn concurrency (vd worker chỉ giữ `N` job song song và tối đa `M` AI call đồng thời), có dead-letter / trạng thái `FAILED` rõ lý do để kiểm tra lại.

---

## 7. Thực tế triển khai & Observability tại WeWIN

Chọn đúng bộ quy tắc theo profile hạ tầng của dự án:

### Profile A: VPS (PM2 + Nginx + PostgreSQL local) — **AdminPanel production**
- **Process & Pool:** Cấu hình số lượng PM2 cluster/instances tương xứng RAM/CPU VPS; tổng DB pool across workers nằm dưới `max_connections` (dành headroom cho backup/admin). Deploy: [`DEPLOY-VPS.md`](./DEPLOY-VPS.md).
- **Zero-downtime & Graceful Shutdown:** Đóng HTTP server và `prisma.$disconnect()` gọn khi nhận `SIGINT`/`SIGTERM`.
- **Database & Backup:** Không mở port `5432` ra public internet; bật `pg_stat_statements`; có lịch `pg_dump` + kiểm tra restore định kỳ; Nginx xử lý TLS, gzip/brotli, giới hạn `client_max_body_size` và header `X-Forwarded-*` tin cậy.
- **Cron:** system crontab gọi endpoint cron với `CRON_SECRET` (`timingSafeEqual`); thiết kế idempotent.
- **Long-running work:** Tách ra worker/queue khi cần; không fire-and-forget job nặng trong request handler.

### Profile B: Serverless Next.js + managed Postgres + Object Storage (sản phẩm WeWIN khác)
- **Payload & Egress:** Tối ưu kích thước JSON trả về, lean `select`, cache catalog khi phù hợp, tránh soft-nav hits DB, không `structuredClone` payload lớn.
- **Cold Start & Pooling:** Dùng connection pooler cho runtime; giữ function gọn.
- **Cron / long-running:** Xác thực secret bằng `timingSafeEqual`; job nặng đẩy sang worker/queue ngoài request timeout.

### Profile C: Backend API / AI Worker tách riêng (Docker / Railway)
- **Container gọn & an toàn:** Multi-stage build, pin tag image cụ thể (tránh `latest`), chạy non-root nếu có thể, không nhúng secret vào image layers/`Dockerfile`.
- **Healthcheck & Limits:** Khai báo `/api/health` kiểm tra app + DB readiness; đặt giới hạn memory/CPU và concurrency worker rõ ràng.

### Observability tối thiểu hiệu quả
- **Logs:** Log lỗi có ngữ cảnh `[scope]` (không log password, session cookie, API key, token, PII nhạy cảm).
- **Database:** Kiểm tra định kỳ `pg_stat_statements` (tổng thời gian chạy, mean time, số lần gọi) để tìm query cần index thay vì đoán mò.
- **Frontend:** Theo dõi Web Vitals (LCP, INP, CLS) và kiểm tra output kích thước route/chunk khi `next build` sau khi thêm thư viện mới.

---

## 8. Performance Budgets (Ngưỡng tham khảo ban đầu)

> Đây là **ngưỡng cảnh báo kỹ thuật** để review code, không phải giới hạn cứng cho mọi trường hợp. Nếu màn hình báo cáo phức tạp hoặc BFF tổng hợp nhiều hệ thống cần vượt ngưỡng, hãy ghi chú lý do và tối ưu song song bằng Streaming/Cache.

| Hạng mục | Mục tiêu khởi điểm | Ghi chú |
|---|---|---|
| **Core Web Vitals (p75)** | LCP `<= 2.5s` · INP `<= 200ms` · CLS `<= 0.1` | Ưu tiên đo thiết bị thực / mobile yếu |
| **Initial Route JS** | `<= 200 KB` compressed | Dynamic import cho chart, editor, bảng nặng |
| **Initial Route CSS** | `<= 50 KB` compressed | Tránh safelist rộng và CSS thừa |
| **Read API (p95)** | `<= 300 ms` | Với BFF gọi nhiều hub con: dùng `Promise.allSettled` + timeout |
| **Write API (p95)** | `<= 500 ms` | Không nhồi tác vụ nặng sync (gửi mail/AI) vào path trả response |
| **Hot DB Query (p95)** | `<= 100 ms` (review nếu `> 250 ms`) | Dùng `EXPLAIN (ANALYZE, BUFFERS)` để kiểm chứng |
| **Polling interval** | `>= 10s` (nếu không có Realtime) | Tạm dừng khi tab ẩn (`visibilityState`) |

---

## 9. Quy trình làm việc bắt buộc cho AI Coding Agent

### 9.1 Trước khi viết code
1. Đọc `AGENTS.md` / `.cursor/rules/` của repo (nếu có) và `package.json` để nắm đúng **version** đang cài.
2. Kiểm tra `prisma/schema.prisma` (model, index hiện có), pattern auth guard, validation, và cache helper của repo đó — **tuân thủ kiến trúc hiện hữu, không tự sáng tác pattern lệch tông**.

### 9.2 Danh sách "KHÔNG BAO GIỜ LÀM"
- ❌ Thêm `useMemo` / `useCallback` / `React.memo` tràn lan không có lý do.
- ❌ Đọc full row hoặc cột JSON/blob lớn cho list/table/dashboard khi có thể dùng `select` gọn.
- ❌ Thêm DB/auth query vào shared root layout làm chậm soft navigation.
- ❌ Tạo N+1 query trong vòng lặp hoặc gọi HTTP/AI bên trong `prisma.$transaction`.
- ❌ Sửa trực tiếp file migration đã áp dụng ở production.
- ❌ Import module `server-only` hoặc Prisma vào `"use client"`.
- ❌ Dùng `dark:` trong các repo WeWIN quy định light-only.
- ❌ Ghép chuỗi class Tailwind động (`bg-${color}-500`).
- ❌ Bịa đặt số benchmark hoặc tuyên bố "nhanh hơn X%" khi chưa chạy đo kiểm.

### 9.3 Trước khi hoàn tất task
1. Chạy tối thiểu: `npm run typecheck` (hoặc `npx tsc --noEmit`), `npm run lint`, và test/build phù hợp phạm vi thay đổi.
2. Tự soát nhanh 5 câu:
   - Có tăng client JS / biến Server Component thành Client Component không cần thiết?
   - Có gây network waterfall, redundant request, hoặc N+1 query?
   - Query mới trên bảng lớn đã có `@@index` phù hợp chưa?
   - API mới đã có auth guard, Zod validation, explicit DTO và `NO_STORE` (nếu private)?
   - Gọi dịch vụ ngoài đã có timeout và xử lý lỗi mềm chưa?
3. Với thay đổi ảnh hưởng hiệu năng/DB/kiến trúc, tóm tắt ngắn gọn trong báo cáo PR/task (chỉ nêu sự thật đã kiểm chứng):
   - **Performance impact & Changes:** (gọn 1–2 câu)
   - **DB / Index / Migration:** (có thêm index hay migration không)
   - **Cache / Timeout / Bundle:** (có thay đổi cache/timeout/dependency mới không)
   - **Checks run:** (lệnh đã chạy & kết quả thực tế)

---

## 10. Tài liệu tham chiếu chính thức

- **Next.js Production & Self-hosting:** https://nextjs.org/docs/app/guides/production-checklist · https://nextjs.org/docs/app/guides/self-hosting
- **React Profiler & Compiler:** https://react.dev/reference/react/Profiler · https://react.dev/learn/react-compiler
- **Tailwind CSS Source Detection:** https://tailwindcss.com/docs/detecting-classes-in-source-files
- **PostgreSQL EXPLAIN & Monitoring:** https://www.postgresql.org/docs/current/using-explain.html · https://www.postgresql.org/docs/current/monitoring-stats.html
- **Core Web Vitals:** https://web.dev/articles/vitals
- **Prisma Performance & Pooling:** https://www.prisma.io/docs/orm/prisma-client/queries/query-optimization-performance
