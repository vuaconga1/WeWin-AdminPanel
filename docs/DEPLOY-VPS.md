# Deploy AdminPanel on Superdata VPS

Production host: `admin.wewin.edu.vn`  
VPS: `27.0.15.229` (Ubuntu 24.04, Nginx + PM2 + Node 22)  
App path: `/var/www/wewin-admin`  
Process: `pm2` app `wewin-admin` on port **3002**  
Database: Neon (unchanged)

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

## Cron

System crontab (Asia/Ho_Chi_Minh):

```cron
5 0 * * * curl -fsS -H "Authorization: Bearer $CRON_SECRET" https://admin.wewin.edu.vn/api/cron/cleanup-ticket-photos >/dev/null 2>&1
```

Replaces Vercel `vercel.json` cron for this host.

## Phase 2 (optional)

Long-lived Node on PM2 can host Socket.IO / SSE for Zalo inbox push (replace 10s poll).
