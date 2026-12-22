-- CreateEnum
CREATE TYPE "MessengerMsgDirection" AS ENUM ('IN', 'OUT');

-- AlterTable
ALTER TABLE "ZaloDeskAccount" ADD COLUMN "ownerUserId" TEXT;

-- CreateTable
CREATE TABLE "MessengerPage" (
    "id" TEXT NOT NULL,
    "pageId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "tokenCipher" TEXT NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MessengerPage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MessengerConversation" (
    "id" TEXT NOT NULL,
    "pageId" TEXT NOT NULL,
    "psid" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "avatarUrl" TEXT,
    "lastMessageAt" TIMESTAMP(3) NOT NULL,
    "lastPreview" VARCHAR(500) NOT NULL,
    "unreadCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MessengerConversation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MessengerMessage" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "mid" TEXT,
    "direction" "MessengerMsgDirection" NOT NULL,
    "body" VARCHAR(4000) NOT NULL,
    "sentAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MessengerMessage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "MessengerPage_pageId_key" ON "MessengerPage"("pageId");

-- CreateIndex
CREATE INDEX "MessengerPage_createdById_idx" ON "MessengerPage"("createdById");

-- CreateIndex
CREATE INDEX "MessengerPage_updatedAt_idx" ON "MessengerPage"("updatedAt");

-- CreateIndex
CREATE INDEX "MessengerConversation_pageId_lastMessageAt_idx" ON "MessengerConversation"("pageId", "lastMessageAt");

-- CreateIndex
CREATE INDEX "MessengerConversation_lastMessageAt_idx" ON "MessengerConversation"("lastMessageAt");

-- CreateIndex
CREATE UNIQUE INDEX "MessengerConversation_pageId_psid_key" ON "MessengerConversation"("pageId", "psid");

-- CreateIndex
CREATE INDEX "MessengerMessage_conversationId_sentAt_idx" ON "MessengerMessage"("conversationId", "sentAt");

-- CreateIndex
CREATE INDEX "MessengerMessage_sentAt_idx" ON "MessengerMessage"("sentAt");

-- CreateIndex
CREATE UNIQUE INDEX "MessengerMessage_conversationId_mid_key" ON "MessengerMessage"("conversationId", "mid");

-- CreateIndex
CREATE INDEX "ZaloDeskAccount_ownerUserId_label_idx" ON "ZaloDeskAccount"("ownerUserId", "label");

-- AddForeignKey
ALTER TABLE "ZaloDeskAccount" ADD CONSTRAINT "ZaloDeskAccount_ownerUserId_fkey" FOREIGN KEY ("ownerUserId") REFERENCES "AdminUser"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MessengerPage" ADD CONSTRAINT "MessengerPage_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "AdminUser"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MessengerConversation" ADD CONSTRAINT "MessengerConversation_pageId_fkey" FOREIGN KEY ("pageId") REFERENCES "MessengerPage"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MessengerMessage" ADD CONSTRAINT "MessengerMessage_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "MessengerConversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
