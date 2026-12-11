# Deploy AdminPanel on Superdata VPS

Production host: `admin.wewin.edu.vn`  
VPS: `27.0.15.229` (Ubuntu 24.04, Nginx + PM2 + Node 22)  
App path: `/var/www/wewin-admin`  
Process: `pm2` app `wewin-admin` on port **3002**  
Database: **PostgreSQL 18 on the same VPS** (`127.0.0.1:5432`, DB/role `wewin_admin`). Neon dump kept as temporary backup only (`/root/wewin-admin-neon.dump`, `/root/wewin-admin-neon.env.bak`) — do not delete until cutover is confirmed.

## First-time / cutover checklist

1. **DNS (PaVietnam / ns1.pavietnam.vn):** set A record `admin` → **`27.0.15.229`**. Delete any old A/CNAME pointing at Vercel (`64.x` / `216.x`).
2. SSL waiter may already be running on the VPS (`/var/log/wewin-admin-ssl-cutover.log`). Or run manually:
   `bash /var/www/wewin-admin/scripts/vps-await-dns-and-ssl.sh`
3. Smoke: `https://admin.wewin.edu.vn/login`, `/api/webhooks/zalo`, `/zalo`.
4. Vercel: remove alias `admin.wewin.edu.vn` / pause production deploys for `admin-panel`.
5. Zalo Developers: keep callback/webhook on `https://admin.wewin.edu.vn/...` (same hostname).

### Pre-DNS smoke (from VPS)

```bash
curl -sS -H 'Host: admin.wewin.edu.vn' http://127.0.0.1/login -o /dev/null -w '%{http_code}\n'
curl -sS http://127.0.0.1:3002/api/webhooks/zalo
```

## Update deploy (after git push)

```bash
ssh root@27.0.15.229
cd /var/www/wewin-admin
git pull --ff-only origin main
export NODE_OPTIONS=--max-old-space-size=3072
npm ci
npx prisma migrate deploy
npm run build
pm2 restart wewin-admin
```

Or: `bash /var/www/wewin-admin/scripts/vps-deploy.sh` (if present on server).

## Database (VPS Postgres)

- Cluster: PostgreSQL **18**, listen `127.0.0.1:5432` only (sibling DBs: `wewin_ielts`, `wewin_cambridge`, `wewin_dailytalk`).
- AdminPanel: database + role **`wewin_admin`**.
- App `.env` on VPS:

```text
DATABASE_URL=postgresql://wewin_admin:***@127.0.0.1:5432/wewin_admin?schema=public
DIRECT_URL=postgresql://wewin_admin:***@127.0.0.1:5432/wewin_admin?schema=public
```

- Rollback to Neon (temporary): restore URLs from `/root/wewin-admin-neon.env.bak` into `/var/www/wewin-admin/.env`, then `pm2 restart wewin-admin`.

## Cron

System crontab (Asia/Ho_Chi_Minh):

```cron
5 0 * * * curl -fsS -H "Authorization: Bearer $CRON_SECRET" https://admin.wewin.edu.vn/api/cron/cleanup-ticket-photos >/dev/null 2>&1
```

Replaces Vercel `vercel.json` cron for this host.

## Zalo inbox Socket.IO (realtime)

App must run via custom server (`node server.mjs`), not plain `next start`, so Socket.IO shares the Node process with webhook/reply handlers. Do **not** start with `tsx` (breaks Next AsyncLocalStorage).

**PM2** (see root `ecosystem.config.cjs`):

```js
script: "server.mjs",
env: { NODE_ENV: "production", PORT: "3002", HOSTNAME: "0.0.0.0" },
```

After changing the process entry: `pm2 delete wewin-admin && pm2 start /var/www/wewin-admin/ecosystem.config.cjs && pm2 save`  
(or run `bash scripts/vps-deploy.sh`).

**Nginx** — upgrade WebSocket for Socket.IO path (inside the `admin.wewin.edu.vn` server block):

```nginx
location ^~ /api/zalo/realtime {
  proxy_pass http://127.0.0.1:3002;
  proxy_http_version 1.1;
  proxy_set_header Upgrade $http_upgrade;
  proxy_set_header Connection $connection_upgrade;
  proxy_set_header Host $host;
  proxy_set_header X-Real-IP $remote_addr;
  proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
  proxy_set_header X-Forwarded-Proto $scheme;
  proxy_read_timeout 86400;
  proxy_buffering off;
}
```

Use `map $http_upgrade $connection_upgrade` (default `upgrade`, empty → `close`). Path is `/api/zalo/realtime` (not `socket.io`) so browser ad blockers do not fake-404 the stream.

Smoke: open `/zalo` while logged in — chip **Trực tiếp**; webhook inbound on **this** host should update list instantly. UI also keeps a ≥10s backup poll (pause when tab hidden).

**Local dev:** Zalo webhook URL is `NEXT_PUBLIC_ADMIN_ORIGIN` (usually production). Inbound OA messages will not hit `localhost` Socket.IO — use backup poll, or tunnel webhook to local, or test realtime on the VPS after deploy. Diagnostic: `GET /api/zalo/realtime-health` → `ioAttached` + `panelRoomClients`.
