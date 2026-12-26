# WeWIN Admin Panel — Project Structure Guide

Bản Windows tùy chọn trong [desktop/WeWin](../desktop/WeWin/README.md) chạy WeWIN và Messenger cá nhân trong hai WebView2 độc lập.

Tài liệu này mô tả **cấu trúc repo** và **ranh giới module** để AI / kỹ sư biết đặt code đúng chỗ khi thêm màn hình, API hoặc tích hợp sản phẩm. Đọc kèm [`AGENTS.md`](../AGENTS.md), [`EPES-WeWIN-Standard.md`](./EPES-WeWIN-Standard.md), [`EPES-CHECKLIST.md`](./EPES-CHECKLIST.md), [`FRONTEND_DESIGN.md`](./FRONTEND_DESIGN.md).

Nguồn chân lý trong code: `package.json` (version), `prisma/schema.prisma`, `src/app/`, `src/lib/`, `src/server/`.

---

## 1. Một dòng về sản phẩm

**WeWIN Admin Panel** = hub nội bộ tại `admin.wewin.edu.vn`: đăng nhập panel, SSO sang sản phẩm học, BFF aggregate (placement / exam / TOEIC / VSTEP / DailyTalk / Chinese), cộng các tool nội bộ (tickets, workspace/HR, FastBots, academic, sale pipeline, working schedule).

**Hạ tầng:** Superdata VPS (`27.0.15.229`, Nginx + PM2 `wewin-admin` :3002) + PostgreSQL 18 trên cùng host (`wewin_admin`). Không share DB với IELTS hub. Chi tiết: [`DEPLOY-VPS.md`](./DEPLOY-VPS.md).

---

## 2. Cây thư mục (ý nghĩa từng lớp)

```text
prisma/
  schema.prisma              Models + @@index (đổi schema = migration mới)
  migrations/                SQL đã áp dụng — KHÔNG sửa file đã chạy production
  seed.ts                    Seed admin local

src/app/                     Next.js App Router
  layout.tsx                 Root shell mỏng (font + NavigationProgress) — không DB
  page.tsx, login/, …        Pages (RSC ưu tiên)
  p/[product]/               Product workspace pages
  api/**/route.ts            Route Handlers mỏng (auth → Zod → service → JSON)
  admin/**/view/             HTML/view proxies (sale pipeline, academic, …)

src/components/              UI Client Components theo feature
  admin-shell.tsx            Sidebar + notices poll
  hub-home.tsx               Dashboard home
  *-panel.tsx                Product list panels (placement, exam, …)
  workspace/, tickets/       Feature UI folders

src/lib/                     Logic dùng chung (server + một số client helper)
  db.ts                      Prisma singleton
  api-auth.ts                requirePanelApi / requireAdminApi / …
  session.ts, roles.ts       Cookie session + role helpers
  client-cache.ts            TTL + in-flight dedupe (chỉ "use client")
  aggregate-*.ts             BFF dashboard / placement
  *-attempts.ts              Hub fetchers (timeout bắt buộc)
  tickets/, workspace/, wework/  Domain services + Zod schemas

src/server/                  Module sync/view nặng hoặc tách biệt
  academic/                  Snapshot học vụ + metrics
  sale-pipeline-server.mjs   Sale pipeline (pg.Pool max:1)
  working-schedule-server.mjs

src/hooks/                   Client hooks (inactivity logout, …)
src/i18n/                    vi/en messages

docs/                        Chuẩn & hướng dẫn (EPES, design, SSO, structure)
.cursor/rules/               Rules luôn apply cho agent
```

---

## 3. Quy tắc đặt code (MUST)

| Việc cần làm | Đặt ở đâu | Không đặt ở đâu |
|---|---|---|
| Page / layout RSC | `src/app/...` | Nhồi Prisma dài trong `page.tsx` |
| API HTTP | `src/app/api/.../route.ts` (mỏng) | Business logic / query phức tạp trong route |
| Nghiệp vụ + Prisma | `src/lib/<domain>/` hoặc `src/server/` | Client Component |
| Zod schema dùng chung | `src/lib/<domain>/schemas.ts` | Chỉ validate HTML / chỉ client |
| UI tương tác | `src/components/` (`"use client"` ở lá) | Import `@/lib/db` / secret / `server-only` |
| Soft-nav cache | `cachedFetch` từ `src/lib/client-cache.ts` | `fetch` lặp lại mỗi lần đổi tab không TTL |
| Migration | `npm run db:migrate` → `prisma/migrations/` | Sửa migration đã deploy |

---

## 4. Luồng request điển hình

### 4.1 Page bảo vệ (RSC)

```text
Browser → app/page.tsx
  → requirePanelPage() / requireAdminPage()
  → render AdminShell + children (có thể Client)
```

Session = HMAC cookie `wewin_session` (`src/lib/session.ts`). Root `layout.tsx` **không** gọi DB.

### 4.2 API panel

```text
Client fetch → api/.../route.ts
  → requirePanelApi() | requireAdminApi() | requireSalePipelineApi()
  → Zod safeParse (body / searchParams)
  → service trong src/lib hoặc src/server
  → Response.json + Cache-Control private (no-store hoặc max-age ngắn cho read aggregate)
```

### 4.3 BFF sang product hub

```text
aggregate-dashboard / *-attempts / dailytalk-admin
  → Bearer WEWIN_HUB_API_KEY
  → AbortController / timeout
  → Promise.all / allSettled (một hub chết không sập cả dashboard)
```

SSO embed: xem [`SSO.md`](./SSO.md).

---

## 5. Role & bề mặt được phép

| Role | Ý nghĩa ngắn | Guard gợi ý |
|---|---|---|
| `ADMIN` | Full panel + `/admin` + accounts | `requireAdminApi("accounts" | "logs")` / `requireAdminPage` |
| `LEADER` | Panel gần full, không `/admin` accounts | `requirePanelApi` |
| `OFFICE` / `ACA` / `MARKETING` | Operator panel; MARKETING không có Sale Pipeline/Contracts/Zalo | `requirePanelApi` |
| `ACCOUNTANT` | Sale Pipeline, Contracts, Workspace (Dự án, Công việc) | `requireSalePipelineApi` (ACA bị chặn) |
| `TEACHER` / `TA` | Tổng quan, Lớp của tôi, Lịch làm việc, Workspace (Dự án, Công việc), IT Ticket | Không có quyền Học vụ; API lớp kiểm tra cả phân công theo tài khoản |

Bảng trên mô tả quyền mặc định. Trang `/admin/accounts/[id]/permissions` và API `PUT /api/admin/users/[id]/permissions` dành cho ADMIN còn quyền Xem và Sửa tài khoản. Khai báo trang và giới hạn cấp thêm trong `src/lib/page-access.ts`. Đọc và ghi ngoại lệ từng tài khoản ở `src/lib/admin-users/page-permissions.ts`.

Không tin `role` / `userId` từ body client. Lấy từ session đã verify.

---

## 6. Module nội bộ → điểm vào

| Module | UI | API / service chính |
|---|---|---|
| Hub home / products | `hub-home`, `*-panel`, `p/[product]` | `/api/dashboard`, `/api/placement`, `*-attempts`, `dailytalk-admin` |
| Tickets | `components/tickets/` | `src/lib/tickets/*`, `/api/tickets/**`, cron cleanup Drive |
| Contracts → Tư vấn luật và hợp đồng | `components/contracts/legal-assistant.tsx`, `/contracts?tab=legal` | `POST /api/contracts/legal`, `src/lib/contracts/legal-service.ts` (Anthropic), `legal-context.ts` (tài liệu LEGAL DEPARTMENT theo tài khoản) |
| Workspace / HR | `components/workspace/` | `src/lib/workspace/*`, `/api/workspace/**` |
| Quản lý công việc | `components/wework/`, `/wework` | `src/lib/wework/*`, `/api/wework/**`, cron `/api/cron/wework-recurrence` |
| FastBots Chat History | `fastbots-chats` on `/zalo?tab=history` | `src/lib/fastbots/*`, webhook + admin hub routes |
| Academic | admin academic view | `src/server/academic/*`, `/api/admin/academic`, internal sync |
| Teaching | `HubHome teachingOnly`, `/my-classes`, `/working-schedule` | `src/server/class-web`, `docs/class-web`, connector độc lập |
| Sale pipeline | admin sale-pipeline view | `sale-pipeline-server.mjs`, internal sync |
| Working schedule | admin working-schedule view | `working-schedule-server.mjs`, internal sync |
| Public invoice requests | `src/app/xuat-hoa-don`, `components/invoice/register-form` | `/api/public/register`, `/api/public/tax-lookup`, `src/lib/invoice/*` |
| Accounts / auth logs | `admin-accounts`, `admin-auth-logs` | `/api/admin/users`, `/api/admin/auth-events` |
| Chat / Zalo OA / Desk / Messenger (ADMIN+OFFICE) | `components/zalo/zalo-hub.tsx`, `/zalo?tab=oa\|xvnt\|ntl\|personal\|messenger\|history` | OA: `src/lib/zalo/*`, `/api/zalo/**`, webhook `/api/webhooks/zalo` · Desk: `src/lib/zalo-desk/*`, `/api/zalo-desk/**` · Messenger: `src/lib/messenger/*`, `/api/messenger/**`, webhook `/api/webhooks/messenger` |
| Hiển thị nhân viên trả lời Zalo Desk | `components/zalo-desk/desk-operator-profile-dialog.tsx` | `/api/zalo-desk/operator-profile`, `lib/zalo-desk/operator-profile.ts` |
| Thẻ tin Zalo Desk (thiệp, vị trí, danh thiếp, OA) | `components/zalo-desk/desk-special-card.tsx` | `lib/zalo-desk/media-parse.ts`, `message-meta.ts`, `message-sync.ts` |

---

## 7. Env & deploy (định hướng)

- **Runtime web:** Node custom server trên VPS (`node server.mjs` / PM2) — `export const runtime = "nodejs"` khi dùng Prisma / crypto / googleapis.
- **DB:** `DATABASE_URL` + `DIRECT_URL` trỏ Postgres local trên VPS (`127.0.0.1:5432/wewin_admin`).
- **Cron:** system crontab → `/api/cron/cleanup-ticket-photos` (xác thực `CRON_SECRET` bằng `timingSafeEqual`).
- **Secrets:** không log `SESSION_SECRET`, hub keys, Drive tokens, cookie session. Set trên VPS `.env` tại `/var/www/wewin-admin/.env`.

Chi tiết env theo feature: `.env.example`, [`SSO.md`](./SSO.md), docs trong `docs/sale-pipeline/`, `docs/working-schedule/`, `docs/academic/`.

---

## 8. Checklist khi thêm feature mới

1. Xác định **page** (RSC) vs **API** vs **service** — route mỏng, logic trong `lib`/`server`.
2. Chọn **guard** đúng role; Zod bound mọi input (max length / take).
3. List query: lean `select` + `take` + `@@index` nếu filter/sort mới trên bảng lớn.
4. UI: token WeWIN trong [`FRONTEND_DESIGN.md`](./FRONTEND_DESIGN.md); **cấm `dark:`**.
5. Soft-nav: `cachedFetch` nếu màn hay quay lại; poll ≥ 10s và chỉ khi tab visible.
6. Outbound: timeout; webhook/cron idempotent.
7. Cập nhật `AGENTS.md` / doc này nếu thêm module hoặc đổi ranh giới thư mục.
8. Chạy `npm run typecheck` (và migrate nếu đổi schema).

- WeWIN Agent: `src/app/wewin-agent/page.tsx`, UI tab `src/components/wewin-agent/agent-hub.tsx`, policy `src/lib/wewin-agent-access.ts`, config server `src/lib/wewin-agent-config.ts`; GPT theo role ACA/MARKETING/OFFICE (Sale), ADMIN xem tất cả. Telegram chỉ ACA/ADMIN. Claude/Gemini mặc định cùng nhóm WeWIN Agent và mở trang web chính thức. URL GPT/Telegram cấu hình bằng `WEWIN_AGENT_*`.

Workspace cho mọi vai trò tạo dự án và công việc theo quyền CRUD trong `src/lib/page-access.ts`. Dịch vụ `src/lib/workspace/service.ts` lưu `createdById`, kiểm tra phạm vi sửa và tham chiếu dự án/công việc cha.

Class Web giới hạn chế độ phía server qua `src/lib/class-web-mode.ts`, biến `CLASS_WEB_MAX_MODE` mặc định READ_ONLY. Guard được dùng ở dịch vụ lớp và Connector, độc lập với CRUD tài khoản.

Trang Buổi học chỉ xem ở `src/components/class-web/reader.tsx`. Quy tắc buổi, lịch và bảng lưu ở `src/lib/class-sessions.ts`; ưu tiên đọc và thời gian thử lại ở `src/server/class-web/reads.ts`. Không import Prisma tại client.
