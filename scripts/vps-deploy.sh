#!/usr/bin/env bash
set -euo pipefail
cd /var/www/wewin-admin
git fetch origin
git reset --hard origin/main
export NODE_OPTIONS=--max-old-space-size=3072
npm ci
npx prisma migrate deploy
npx prisma generate
npx next build
# Custom server (Next + Zalo Socket.IO) — replace legacy `next start` process.
pm2 delete wewin-admin >/dev/null 2>&1 || true
pm2 start /var/www/wewin-admin/ecosystem.config.cjs
pm2 save
sleep 3
curl -fsS -o /dev/null -w "local_login:%{http_code}\n" http://127.0.0.1:3002/login
curl -fsS http://127.0.0.1:3002/api/webhooks/zalo; echo
