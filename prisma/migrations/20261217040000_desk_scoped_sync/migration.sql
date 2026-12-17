BEGIN;
ALTER TABLE "ZaloDeskAccount" ADD COLUMN "phoneSyncFromSeqId" BIGINT;
-- The same group message can legitimately arrive at two different nicks.
CREATE UNIQUE INDEX "ZaloDeskMessage_conversationId_zaloMsgId_key"
  ON "ZaloDeskMessage" ("conversationId", "zaloMsgId");
DROP INDEX "ZaloDeskMessage_zaloMsgId_key";
COMMIT;
