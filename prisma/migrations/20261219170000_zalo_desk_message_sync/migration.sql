-- AlterTable
ALTER TABLE "ZaloDeskConversation"
  ADD COLUMN "peerSeenMsgId" TEXT,
  ADD COLUMN "peerDeliveredMsgId" TEXT;

-- AlterTable
ALTER TABLE "ZaloDeskMessage"
  ADD COLUMN "meta" JSONB,
  ADD COLUMN "recalled" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "ZaloDeskReaction" (
  "id" TEXT NOT NULL,
  "messageId" TEXT NOT NULL,
  "fromId" TEXT NOT NULL,
  "fromName" TEXT NOT NULL,
  "icon" VARCHAR(16) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "ZaloDeskReaction_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ZaloDeskReaction_messageId_fromId_key" ON "ZaloDeskReaction"("messageId", "fromId");

-- CreateIndex
CREATE INDEX "ZaloDeskReaction_messageId_idx" ON "ZaloDeskReaction"("messageId");

-- AddForeignKey
ALTER TABLE "ZaloDeskReaction"
  ADD CONSTRAINT "ZaloDeskReaction_messageId_fkey"
  FOREIGN KEY ("messageId") REFERENCES "ZaloDeskMessage"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
