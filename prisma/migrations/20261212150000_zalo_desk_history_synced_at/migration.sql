-- First-login history backfill marker for Zalo Desk nicks.
ALTER TABLE "ZaloDeskAccount" ADD COLUMN IF NOT EXISTS "historySyncedAt" TIMESTAMP(3);

CREATE INDEX IF NOT EXISTS "ZaloDeskAccount_historySyncedAt_idx" ON "ZaloDeskAccount"("historySyncedAt");
