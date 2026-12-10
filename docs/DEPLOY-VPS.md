# Deploy AdminPanel on Superdata VPS

Production host: `admin.wewin.edu.vn`  
VPS: `27.0.15.229` (Ubuntu 24.04, Nginx + PM2 + Node 22)  
App path: `/var/www/wewin-admin`  
Process: `pm2` app `wewin-admin` on port **3002**  
Database: Neon (unchanged)

## First-time / cutover checklist

1. DNS (PaVietnam): A record `admin` → `27.0.15.229` (remove old Vercel A/CNAME).
2. On VPS: `certbot --nginx -d admin.wewin.edu.vn` (after DNS propagates).
3. Smoke: `https://admin.wewin.edu.vn/login`, `/api/webhooks/zalo`, `/zalo`.
4. Vercel: remove `admin.wewin.edu.vn` from the project domains / pause production deploys.
5. Zalo Developers: keep callback/webhook on `https://admin.wewin.edu.vn/...` (same hostname).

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
