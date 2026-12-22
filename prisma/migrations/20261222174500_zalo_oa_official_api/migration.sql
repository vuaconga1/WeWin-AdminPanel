-- AlterTable
ALTER TABLE "ZaloConversation"
  ADD COLUMN "lastInboundAt" TIMESTAMP(3),
  ADD COLUMN "isFollower" BOOLEAN,
  ADD COLUMN "userAlias" TEXT,
  ADD COLUMN "userExternalId" TEXT,
  ADD COLUMN "sharedName" TEXT,
  ADD COLUMN "phone" TEXT,
  ADD COLUMN "address" TEXT,
  ADD COLUMN "city" TEXT,
  ADD COLUMN "district" TEXT,
  ADD COLUMN "userDob" TEXT,
  ADD COLUMN "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "notes" VARCHAR(2000),
  ADD COLUMN "profileJson" JSONB;

-- AlterTable
ALTER TABLE "ZaloMessage"
  ADD COLUMN "mediaName" TEXT,
  ADD COLUMN "mediaSize" INTEGER,
  ADD COLUMN "quoteZaloMsgId" TEXT,
  ADD COLUMN "quotePreview" VARCHAR(500),
  ADD COLUMN "reactions" JSONB,
  ADD COLUMN "payload" JSONB,
  ADD COLUMN "deliveredAt" TIMESTAMP(3),
  ADD COLUMN "seenAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "ZaloConversation_oaId_lastInboundAt_idx" ON "ZaloConversation"("oaId", "lastInboundAt");
