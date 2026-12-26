# WeWIN SSO

## Admin Panel login

Admin Panel uses a local login form against its own Postgres `AdminUser` table.
Successful login sets `wewin_session` (HMAC-SHA256, same shape as IELTS).

The Admin Panel automatically signs out other panel roles after 20 minutes of browser inactivity. ADMIN is exempt from this timer. The normal session expiration still applies to every role.

On protected requests the panel resolves the signed account ID against current role, campus and page permissions. The following role descriptions specify defaults. ADMIN can grant any listed page/tab to any panel account, including product access for teaching roles. Product APIs and SSO bridges honor these current grants and check the specific product before minting a token. IELTS and Cambridge Placement have separate permissions. Changes apply on the next server request. They do not revoke native sessions already issued by other products. Account mutations and editing permissions remain ADMIN-only even when another role has accounts read access.

`TEACHER` and `TA` can sign in, with default access limited to the dashboard overview (`/`, no chats tab),
assigned classes (`/my-classes`), working schedule (`/working-schedule`) and IT Tickets
(`/tickets`). Without extra grants, other panel pages redirect home; product data APIs and SSO bridges return
403. Own password/avatar and ticket sidebar notices remain available. Class assignment checks remain in force after a page grant.

`MARKETING` can sign in as a non-admin panel operator and sees the Marketing GPT under
`/wewin-agent`. `OFFICE` maps to the Sale GPT and `ACA` to the Academic GPT. ADMIN
sees all team links; Telegram defaults to ACA/ADMIN. Claude and Gemini tabs default
to the same WeWIN Agent roles and open the official sites so each member signs in
with their own account. MARKETING has no default access to
Zalo, Sale Pipeline, Contracts or the accounts list. Explicit page grants can enable them. Existing product SSO
guards remain in effect. This page launches each custom GPT in the member's own
ChatGPT account; it does not share conversation history between panel users.

Contracts legal assistance (`/contracts?tab=legal`) uses the panel session and
`contracts.legal` grant (ADMIN, OFFICE and ACCOUNTANT by default). Its API uses
the server's Anthropic key. It has no access to a member's Claude login, projects
or chat history. A separately curated LEGAL DEPARTMENT folder is available only
to panel user IDs listed in `CONTRACTS_LEGAL_CONTEXT_USER_IDS` with the tab grant.
See [API configuration](DATA_AND_API.md).

Cookie flags: `HttpOnly`, `SameSite=Lax`, `Secure` (prod / when Domain set), `Path=/`, `Max-Age=14d`.

| Variable | Notes |
|----------|--------|
| `SESSION_SECRET` | ≥16 chars; match IELTS / Chinese if they verify the same cookie |
| `SESSION_COOKIE_DOMAIN` | Production: `.wewin.edu.vn`. Omit on localhost |
| `WEWIN_HUB_API_KEY` | ≥16 chars; **must match** every product hub + embed SSO consume |

## Embed SSO (iframe «Trang chính» → product admin)

Product apps do **not** share one cookie format. Admin Panel mints a short-lived
token and each product sets its **native** admin session.

```
Admin /p/{product} → tab Trang chính
  → iframe src=/api/sso/embed?product=ielts&embed=1
  → verify wewin_session and current product page permission
  → mint token (HMAC WEWIN_HUB_API_KEY, TTL ~90s)
  → 302 {productOrigin}/api/hub/embed-sso-consume?token=…&product=…&embed=1
  → product sets its own admin cookie
  → 302 product admin path
```

| Product | Consume | Native session | Landing |
|---------|---------|----------------|---------|
| IELTS | `/api/hub/embed-sso-consume` | `wewin_session` HMAC ADMIN | `/admin` |
| Cambridge | `/api/hub/embed-sso-consume` | `wewin_admin` (Partitioned when `embed=1`) | `/admin` |
| Exam | `/api/hub/embed-sso-consume` | DB hex `wewin_session` | `/?screen=staff` |
| TOEIC | `/api/hub/embed-sso-consume` | NextAuth `wewin-toeic.session-token` | `/manage/toeic` |
| DailyTalk | `/api/hub/embed-sso-consume` | `ww_session` (DB user ADMIN) | `/admin` |
| Chinese | `/api/hub/embed-sso-consume` | `wewin_zh_session` HMAC ADMIN | `/admin` |
| VSTEP | *(pending — no local consume yet)* | — | `/manage/vstep` |

«Mở tab mới» uses the same bridge with `embed=0` (top-level; Cambridge uses Lax cookie).

### Product-side env

| App | Extra vars |
|-----|------------|
| Exam | `HUB_SSO_ADMIN_USERNAME` — admin username in practice DB if token username differs |
| TOEIC | `HUB_SSO_ADMIN_EMAIL` — fallback ADMIN email in TOEIC DB; needs `AUTH_SECRET` |
| DailyTalk | `HUB_SSO_ADMIN_EMAIL` — fallback ADMIN email |
| All | `WEWIN_HUB_API_KEY` identical to Admin Panel; CSP `frame-ancestors` includes `admin.wewin.edu.vn` |

### Cambridge cross-site note

Cambridge is on `*.vercel.app` (cross-site vs Admin Panel). Embed SSO sets
`SameSite=None; Secure; Partitioned` when `embed=1`. Prefer adding
`cambridge.wewin.edu.vn` later so same-site Lax works without CHIPS.

Attempt deep-link SSO remains `/api/cambridge-sso?attempt=…` → Cambridge
`/api/hub/sso-consume` (Lax cookie, top-level).

## Attempt SSO («Xem bài» → product attempt detail)

IELTS / Exam / TOEIC / VSTEP reuse the embed SSO protocol above instead
of linking straight to the product (which bounced to the product `/login`):

```
AdminPanel list → /api/sso/attempt?product=ielts&attempt=…&slug=…
  → require panel wewin_session
  → mint embed token (same shape as /api/sso/embed, TTL ~90s)
  → 302 {productOrigin}/api/hub/embed-sso-consume?token=…&product=…&next=…
  → product sets its native admin cookie
  → 302 next (attempt detail)
```

`next` is rebuilt server-side in `attemptDetailPath()` from validated
`attempt`/`slug` only — clients never supply a destination:

| Product | Bridge | Detail path (`next`) |
|---------|--------|----------------------|
| IELTS | `/api/sso/attempt?product=ielts&attempt=…&slug=…` | `/practice/{slug}/{id}/result` |
| Exam | `/api/sso/attempt?product=exam&attempt=…` | `/?screen=staff&attempt={id}` |
| TOEIC | `/api/sso/attempt?product=toeic&attempt=…` | `/manage/toeic/history/{id}` |
| VSTEP | `/api/sso/attempt?product=vstep&attempt=…` | `/manage/vstep/history/{id}` |

Cambridge keeps its separate attempt-token bridge because its consume
endpoint (`/api/hub/sso-consume`) verifies a different token shape.

### Product-side requirement for `next`

Each product's `/api/hub/embed-sso-consume` must accept `next`, validate
it is a same-origin relative path (starts with `/`, not `//`, no
scheme/host — otherwise ignore it), set the native admin cookie, then
redirect to `next`; fall back to the admin landing when `next` is
missing/invalid. Without `next` support the click still sets the admin
cookie and lands on the admin page, so later direct detail links in the
same browser open without a second login.

Deployment status (verified against production):

| Product | Consume in production | `next` support |
|---------|-----------------------|----------------|
| IELTS | Deployed — consume live since `435b4c3`; `next` support pushed `7b9e496`, production build Ready | Live |
| Exam | Deployed — consume ported into `WeWIN-Education/Wewin-Education` (`demo-luyen-thi/…`), pushed `913d0ff3` (rebased onto `5817a416`, GA4 header kept); production probe returns 302 to `/?screen=login` without token | Live |
| TOEIC | Deployed — consume pushed `d2c3c21` in `wewin-toeic`; production probe returns 302 to `/login` without token | Live |
| VSTEP | No consume endpoint yet | Pending — VSTEP ships `/api/hub/embed-sso-consume` with the `next` behavior above |

Until Exam/TOEIC are redeployed, their «Xem bài» bridge clicks land on
the product 404 page (the consume route does not exist in production),
not on the AdminPanel — the bridge itself is working.

## Production checklist

1. Admin Panel: `SESSION_COOKIE_DOMAIN=.wewin.edu.vn`, `WEWIN_HUB_API_KEY`, product `*_PUBLIC_SITE_URL`
2. Each product: same `WEWIN_HUB_API_KEY`, deploy consume route + `frame-ancestors`
3. Exam/TOEIC/DailyTalk: map Admin Panel user → local ADMIN (`HUB_SSO_ADMIN_*`)
4. Redeploy Admin Panel + every product after shipping consume endpoints

## Logout

Clear **host-only** and **Domain** variants of `wewin_session` on Admin Panel logout
(`clearSessionCookies`). Product apps clear their own cookies on their logout.

Local page action permissions use `page:create|update|delete`. They restrict mutations in this panel and do not change native permissions inside embedded products. Every panel role has Workspace projects/tasks access by default, subject to per-account exclusions.
