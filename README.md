# WeWIN Admin Panel

Standalone hub at **`admin.wewin.edu.vn`** (own repo / deploy).

## What it is

- **Own backend**: Next.js API routes + Prisma + **PostgreSQL** (not shared with IELTS).
- **SSO**: Admin Panel login issues `wewin_session`; product «Trang chính» iframe uses embed SSO handoff (`/api/sso/embed` → product `/api/hub/embed-sso-consume`). See [docs/SSO.md](docs/SSO.md).
- **Local admin fallback**: `AdminUser` in Postgres when `IELTS_LOGIN_URL` is unset.
- **Placement list**: BFF → IELTS/Cambridge hub APIs (Bearer), with local DB fallback.
- **Product deep-links**: optional links to each product’s native `/admin` UI.

## Local

```bash
cp .env.example .env.local
# Set DATABASE_URL to your Postgres, SESSION_SECRET (≥16), ADMIN_SEED_* 
cp .env.local .env   # Prisma CLI reads .env
npm install
npm run db:migrate
npm run db:seed
npm run dev          # http://localhost:3000
```

Default seed (override via env): `admin@wewin.local` / `Admin123!`

Local Postgres used in this workspace (optional): `postgresql://wewin@127.0.0.1:5433/wewin_admin`

## Production

Production runs on Superdata VPS (`admin.wewin.edu.vn`) with PostgreSQL 18 on the same host — not the IELTS DB. See [docs/DEPLOY-VPS.md](docs/DEPLOY-VPS.md).

1. Set `DATABASE_URL` / `DIRECT_URL`, `SESSION_SECRET`, and other secrets in `/var/www/wewin-admin/.env`.
2. Push `main`, then on the VPS run `bash /var/www/wewin-admin/scripts/vps-deploy.sh` (migrate + build + PM2).
3. Smoke `https://admin.wewin.edu.vn/login`.
