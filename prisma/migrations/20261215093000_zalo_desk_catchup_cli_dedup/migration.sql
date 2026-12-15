-- Catch-up health markers + cliMsgId lookup for outbound/echo dedup.
ALTER TABLE "ZaloDeskAccount" ADD COLUMN IF NOT EXISTS "lastCatchUpAt" TIMESTAMP(3);
ALTER TABLE "ZaloDeskAccount" ADD COLUMN IF NOT EXISTS "lastCatchUpInserted" INTEGER;

CREATE INDEX IF NOT EXISTS "ZaloDeskAccount_lastCatchUpAt_idx" ON "ZaloDeskAccount"("lastCatchUpAt");
CREATE INDEX IF NOT EXISTS "ZaloDeskMessage_cliMsgId_idx" ON "ZaloDeskMessage"("cliMsgId");
