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
pm2 restart wewin-admin
pm2 save
curl -fsS -o /dev/null -w "local_login:%{http_code}\n" http://127.0.0.1:3002/login
curl -fsS http://127.0.0.1:3002/api/webhooks/zalo; echo
