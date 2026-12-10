#!/usr/bin/env bash
# Run on VPS after PaVietnam A record admin → 27.0.15.229
set -euo pipefail
EXPECTED=27.0.15.229
DOMAIN=admin.wewin.edu.vn
echo "Waiting for $DOMAIN A → $EXPECTED ..."
for i in $(seq 1 60); do
  IP=$(dig +short "$DOMAIN" A | tail -n1 | tr -d '\r')
  echo "  try $i: $IP"
  if [ "$IP" = "$EXPECTED" ]; then
    break
  fi
  sleep 10
done
IP=$(dig +short "$DOMAIN" A | tail -n1 | tr -d '\r')
if [ "$IP" != "$EXPECTED" ]; then
  echo "DNS not ready ($IP). Abort SSL."
  exit 1
fi
certbot --nginx -d "$DOMAIN" --non-interactive --agree-tos -m admin@wewin.edu.vn --redirect
curl -fsS -o /dev/null -w "https_login:%{http_code}\n" "https://$DOMAIN/login"
curl -fsS "https://$DOMAIN/api/webhooks/zalo"; echo
