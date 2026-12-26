# AGENTS.md — WeWIN Admin Panel

Read this file first before modifying code in this repository.  
Engineering & performance standard: [`docs/EPES-WeWIN-Standard.md`](docs/EPES-WeWIN-Standard.md).  
Adoption checklist (current repo status): [`docs/EPES-CHECKLIST.md`](docs/EPES-CHECKLIST.md).

## What this product is

Unified internal hub at `admin.wewin.edu.vn` connecting WeWIN learning products (IELTS, Cambridge, TOEIC, VSTEP, DailyTalk, Chinese) plus internal modules:
- **SSO & Hub BFF:** Issues `wewin_session` and mints short-lived embed SSO tokens (`/api/sso/embed`, `/api/cambridge-sso`, `/api/sso/attempt`) — see [`docs/SSO.md`](docs/SSO.md).
- **Contracts → Tư vấn luật và hợp đồng** at `/contracts?tab=legal` uses `contracts.legal` (ADMIN, OFFICE, ACCOUNTANT by default). Support standalone legal questions and contracts. Proactively flag material risks, omissions and proposed mitigations before signing, even on narrow questions. `POST /api/contracts/legal` calls Anthropic with server-only `ANTHROPIC_API_KEY` and optional `CONTRACTS_LEGAL_MODEL`. Keep chat and attachments out of logs, persistent storage and shared caches. See [`docs/DATA_AND_API.md`](docs/DATA_AND_API.md).
  LEGAL DEPARTMENT references require both the page grant and an explicit `AdminUser.id` in `CONTRACTS_LEGAL_CONTEXT_USER_IDS`. Only read approved files from `CONTRACTS_LEGAL_CONTEXT_DIR` outside the repo. Do not import conversations or Claude account data.
- **Public invoice requests:** `/xuat-hoa-don` (legacy `/dang-ky-goi-dailytalk` redirects here). No login. Collects course + billing details and emails the office; requests are not stored. Tax-code lookup uses `DOANHNGHIEP_API_KEY` and `TaxLookupCache`. DailyTalk payment invoices stay on DailyTalk.
- **Internal tools:** Admin accounts & auth audit logs, Bug/Feature Tickets (with Google Drive attachments & monthly cleanup cron), Workspace/HR tasks, Quản lý công việc `/wework` (module mới theo luồng phòng ban/dự án, giao một người nhận, Công việc của tôi; `/workspace` giữ nguyên đến khi migrate), FastBots webhook/chats, Chat (sidebar **ADMIN + OFFICE only**, label **Chat**): `/zalo?tab=oa` (OA); ADMIN campus Desk `/zalo?tab=xvnt|ntl`; OFFICE shared campus Desk `/zalo?tab=xvnt|ntl` (current AdminUser.campus; Softtynet `zca-js`; offline catch-up + phone ZDB sync; media URL purge ~60d; ToS risk; `/zalo-desk` redirects by role). Tab **Zalo cá nhân** (`/zalo?tab=personal`) giữ nick riêng của từng tài khoản; nút **+** trên thanh tab thêm nick campus (ADMIN), Zalo cá nhân, hoặc Fanpage Messenger (`/zalo?tab=messenger`). Messenger cá nhân mở cửa sổ Facebook riêng trên web hoặc khung WebView2 trong [bản Windows](desktop/WeWin/README.md). Chat History FastBots nằm ở `/zalo?tab=history` (legacy `/?tab=chats` chuyển sang đây). AdminUser has optional `campus` (NTL/XVNT); OFFICE without campus has no shared Desk access. **WeWIN Agent** `/wewin-agent`: Telegram for ACA/ADMIN (`WEWIN_AGENT_TELEGRAM_URL`); custom GPT per team ACA/MARKETING/OFFICE (Sale), ADMIN sees all. GPT links: `WEWIN_AGENT_{ACA|MARKETING|SALE}_CHATGPT_URL`; each member opens their own ChatGPT conversation. Tabs Claude (`claude.ai`) and Gemini (`gemini.google.com`) default to ACA/MARKETING/OFFICE/ADMIN; each member opens the official site and signs in with their own account. Claude and Gemini block iframe embedding. `MARKETING` is a separate panel role (no Zalo, Sale Pipeline, Contracts or account administration). Academic / Sale Pipeline / Working Schedule sync & views.
- **Deployment:** Superdata VPS `27.0.15.229` (Nginx + PM2 `wewin-admin` :3002) + PostgreSQL 18 on the same host (`wewin_admin`). Deploy notes: [`docs/DEPLOY-VPS.md`](docs/DEPLOY-VPS.md). Cron: ticket photos + `/api/cron/cleanup-zalo-desk-media` (default media retention 60 days) + `/api/cron/wework-recurrence`.

## Stack

- **Framework:** Next.js `15.5.24` (App Router) · React `19.1.0` · TypeScript `5`
- **Styling:** Tailwind CSS v4 (`@tailwindcss/postcss`, `@theme inline` in `src/app/globals.css`)
- **Database:** Prisma `6.19.0` + PostgreSQL (`pg`, singleton in `src/lib/db.ts`)
- **Validation & Security:** Zod `4`, `bcryptjs`, `server-only`, `googleapis`

## Commands

| Task | Command |
|---|---|
| Dev server | `npm run dev` (`node server.mjs` — Next + Zalo OA/Desk Socket.IO, `http://localhost:3000`) |
| Typecheck | `npm run typecheck` (`tsc --noEmit`) |
| Lint | `npm run lint` (`eslint`) |
| Production | `npm run build` then `npm start` (`node server.mjs`, set `PORT`/`NODE_ENV`; VPS uses PM2 `:3002`) |
| Migrations | `npm run db:migrate` (dev) · `npm run db:deploy` (prod) |
| Seed / Studio | `npm run db:seed` · `npm run db:studio` |
| Session test | `npm run test:session` |

## Repo map

```text
prisma/
  schema.prisma           PostgreSQL models & indexes (AdminUser, tickets, workspace, snapshots...)
  migrations/             Applied SQL migrations (never rewrite applied migrations)
src/
  app/                    App Router pages, layouts, and API Route Handlers
  components/             UI components (admin-shell, hub-home, tickets/, workspace/, panels)
  hooks/                  Client hooks (e.g. use-inactivity-logout.ts)
  i18n/                   Locale messages (vi.json, en.json) & loader
  lib/                    Server services, schemas, auth guards, SSO, BFF aggregators, client-cache
  server/                 Academic, Sale Pipeline & Working Schedule server modules/views
docs/
  EPES-WeWIN-Standard.md  Unified WeWIN engineering & performance standard
  EPES-CHECKLIST.md       Adoption status (what is done / out of scope)
  PROJECT_STRUCTURE.md    Repo map, module boundaries, where to put code
  DATA_AND_API.md         Prisma hot paths, API/DTO/cache conventions
  FRONTEND_DESIGN.md      WeWIN brand UI tokens, surfaces & layout rules
  SSO.md                  Hub SSO & embed handoff protocol
```

## Non-negotiable conventions

1. **Auth & role guards on every protected surface:**
   - RSC pages: `requirePanelPage(returnPath)` for granted page access; `requireAdminPage(returnPath)` for admin operations such as editing permissions (`src/lib/require-admin-page.ts`).
   - Per-account pages: `/admin/accounts/[id]/permissions` (ADMIN with accounts access). Use `src/lib/page-access.ts` for page/tab defaults and extra grants. ADMIN may grant any listed page/tab to any panel role, including other Zalo campuses, agent teams, accounts and logs. Role descriptions above are defaults. Authorize on the server, including direct links, views and SSO. See `docs/DATA_AND_API.md`.
   - API routes: `requirePanelApi({ page })`, `requireAdminApi(page)`, or `requireSalePipelineApi()` (`src/lib/api-auth.ts`). Page access uses current per-account grants. Account mutations and permission editing remain ADMIN-only; granting `accounts` to other roles permits read access only.
   - CRUD uses `canWrite` with `SessionUser.writes`. Permission editing requires accounts:update, users must retain their own accounts read/update access. Existing domain guards still apply.
   - Never trust `userId` or `role` sent from client requests.
   - `TEACHER` / `TA` defaults: `/` (dashboard overview), `/my-classes` and assigned class pages, `/working-schedule`, `/tickets`, `/wework` (Công việc của tôi, Phòng ban/dự án, Báo cáo). Explicit page grants can enable other pages, product APIs and SSO bridges. `requirePanelApi()` without a named page still rejects these roles unless `allowTeaching` is enabled. Workspace Dự án/Công việc are also default pages for every panel role. All panel accounts can create projects/tasks when the CRUD permission allows it, without being a team leader. Created records retain creator visibility and editing through createdById. Class assignments and data mutation guards remain separate from page access.
   - Class Web server ceiling `CLASS_WEB_MAX_MODE` defaults to READ_ONLY. Connector mode and account CRUD cannot override it. Production uses existing Academic snapshots, no sample directory seeds.
   - Class Web background reads are opt-in per branch via `CLASS_WEB_PRELOAD_NTL` / `CLASS_WEB_PRELOAD_XVNT` (literal true). Keep foreground priority and branch/lease restrictions. See docs/class-web/README.md.
2. **Server vs Client boundaries:**
   - Keep `"use client"` at interactive leaves. Never import DB (`@/lib/db`), secrets, or `server-only` modules into Client Components.
   - Keep root `src/app/layout.tsx` free of blocking DB/auth queries so navigation stays fast.
3. **Database & DTO safety:**
   - Always use explicit lean `select` on list/user queries (`leanUserSelect` pattern) — never expose `passwordHash`, raw secrets, or oversized unused JSON blobs.
   - Any new hot `where`/`orderBy` query on growing tables must ship with matching `@@index` in `prisma/schema.prisma`.
4. **UI & Design consistency:**
   - Follow [`docs/FRONTEND_DESIGN.md`](docs/FRONTEND_DESIGN.md) (`wewin-navy`, `wewin-gold`, `wewin-bg`, `wewin-border`, `wewin-accent-blue`).
   - **Light theme only:** Do not add `dark:` Tailwind classes.
   - Keep Tailwind utility names statically detectable (no dynamic `` `bg-${color}-500` `` concatenation).
5. **External BFF, Webhook & Cron resilience:**
   - Workspace assignments enqueue mail for newly assigned account emails in the write transaction. Keep Resend delivery outside it (see `src/lib/workspace/assignment-mail.ts`).
   - Verify cron/webhook/internal-sync secrets with `timingSafeEqual`.
   - Set explicit timeouts on upstream product APIs, Google Drive calls, and mail/webhook requests; fail softly in BFF aggregators so one slow product does not hang the whole hub.
6. **Structure & data conventions:**
   - Prefer [`docs/PROJECT_STRUCTURE.md`](docs/PROJECT_STRUCTURE.md) when adding folders/modules.
   - Prefer [`docs/DATA_AND_API.md`](docs/DATA_AND_API.md) for Prisma selects, indexes, Cache-Control, and workspace description hydration.
   - Accounts and Workspace HR directory share the single `AdminUser` table (`position`, `hrTeams`, `active`). Do not reintroduce a separate `HrStaff` table; account creation/editing lives on `/admin/accounts`. `active = false` marks Workspace inactive without deleting the login account or blocking sign-in.
7. **Before completing work:**
   - Run `npm run typecheck` and `npm run lint` (plus `npm run test:session` or `npm run build` when relevant to auth/schema/route changes).
   - Keep docs (`docs/SSO.md`, `docs/FRONTEND_DESIGN.md`, `docs/PROJECT_STRUCTURE.md`, `docs/DATA_AND_API.md`, `AGENTS.md`) accurate when routes, roles, or env vars change.
