-- CreateEnum
CREATE TYPE "ZaloDeskAccountStatus" AS ENUM ('PENDING_QR', 'CONNECTED', 'DISCONNECTED', 'ERROR');

-- CreateEnum
CREATE TYPE "ZaloDeskPipelineStage" AS ENUM ('NEW', 'CONTACTED', 'INTERESTED', 'CONVERTED', 'LOST');

-- CreateEnum
CREATE TYPE "ZaloDeskThreadType" AS ENUM ('USER', 'GROUP');

-- CreateEnum
CREATE TYPE "ZaloDeskMsgDirection" AS ENUM ('IN', 'OUT');

-- CreateTable
CREATE TABLE "ZaloDeskAccount" (
    "id" TEXT NOT NULL,
    "label" TEXT NOT NULL DEFAULT 'Zalo nick',
    "displayName" TEXT,
    "zaloOwnId" TEXT,
    "avatarUrl" TEXT,
    "status" "ZaloDeskAccountStatus" NOT NULL DEFAULT 'DISCONNECTED',
    "sessionCipher" TEXT,
    "lastError" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ZaloDeskAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ZaloDeskAccountGrant" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ZaloDeskAccountGrant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ZaloDeskContact" (
    "id" TEXT NOT NULL,
    "zaloUserId" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "phone" TEXT,
    "pipelineStage" "ZaloDeskPipelineStage" NOT NULL DEFAULT 'NEW',
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "ownerUserId" TEXT,
    "primaryAccountId" TEXT,
    "notes" VARCHAR(2000),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ZaloDeskContact_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ZaloDeskConversation" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "threadId" TEXT NOT NULL,
    "threadType" "ZaloDeskThreadType" NOT NULL,
    "title" TEXT NOT NULL,
    "avatarUrl" TEXT,
    "lastMessageAt" TIMESTAMP(3) NOT NULL,
    "lastPreview" VARCHAR(500) NOT NULL,
    "unreadCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ZaloDeskConversation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ZaloDeskMessage" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "zaloMsgId" TEXT,
    "cliMsgId" TEXT,
    "direction" "ZaloDeskMsgDirection" NOT NULL,
    "fromId" TEXT NOT NULL,
    "fromName" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "mediaUrl" TEXT,
    "mediaType" TEXT,
    "sentAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ZaloDeskMessage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ZaloDeskAccount_status_idx" ON "ZaloDeskAccount"("status");

-- CreateIndex
CREATE INDEX "ZaloDeskAccount_zaloOwnId_idx" ON "ZaloDeskAccount"("zaloOwnId");

-- CreateIndex
CREATE INDEX "ZaloDeskAccount_updatedAt_idx" ON "ZaloDeskAccount"("updatedAt");

-- CreateIndex
CREATE INDEX "ZaloDeskAccountGrant_userId_idx" ON "ZaloDeskAccountGrant"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "ZaloDeskAccountGrant_accountId_userId_key" ON "ZaloDeskAccountGrant"("accountId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "ZaloDeskContact_zaloUserId_key" ON "ZaloDeskContact"("zaloUserId");

-- CreateIndex
CREATE INDEX "ZaloDeskContact_pipelineStage_updatedAt_idx" ON "ZaloDeskContact"("pipelineStage", "updatedAt");

-- CreateIndex
CREATE INDEX "ZaloDeskContact_ownerUserId_idx" ON "ZaloDeskContact"("ownerUserId");

-- CreateIndex
CREATE INDEX "ZaloDeskContact_primaryAccountId_idx" ON "ZaloDeskContact"("primaryAccountId");

-- CreateIndex
CREATE INDEX "ZaloDeskConversation_accountId_lastMessageAt_idx" ON "ZaloDeskConversation"("accountId", "lastMessageAt" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "ZaloDeskConversation_accountId_threadId_key" ON "ZaloDeskConversation"("accountId", "threadId");

-- CreateIndex
CREATE UNIQUE INDEX "ZaloDeskMessage_zaloMsgId_key" ON "ZaloDeskMessage"("zaloMsgId");

-- CreateIndex
CREATE INDEX "ZaloDeskMessage_conversationId_sentAt_idx" ON "ZaloDeskMessage"("conversationId", "sentAt");

-- CreateIndex
CREATE INDEX "ZaloDeskMessage_sentAt_idx" ON "ZaloDeskMessage"("sentAt");

-- AddForeignKey
ALTER TABLE "ZaloDeskAccountGrant" ADD CONSTRAINT "ZaloDeskAccountGrant_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "ZaloDeskAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ZaloDeskAccountGrant" ADD CONSTRAINT "ZaloDeskAccountGrant_userId_fkey" FOREIGN KEY ("userId") REFERENCES "AdminUser"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ZaloDeskContact" ADD CONSTRAINT "ZaloDeskContact_primaryAccountId_fkey" FOREIGN KEY ("primaryAccountId") REFERENCES "ZaloDeskAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ZaloDeskConversation" ADD CONSTRAINT "ZaloDeskConversation_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "ZaloDeskAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ZaloDeskMessage" ADD CONSTRAINT "ZaloDeskMessage_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "ZaloDeskConversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
