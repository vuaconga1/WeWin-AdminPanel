-- Zalo OA inbox conversations + messages
CREATE TABLE "ZaloConversation" (
    "id" TEXT NOT NULL,
    "oaId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "lastMessagePreview" VARCHAR(500) NOT NULL,
    "lastMessageAt" TIMESTAMP(3) NOT NULL,
    "unreadCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ZaloConversation_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ZaloConversation_oaId_userId_key" ON "ZaloConversation"("oaId", "userId");
CREATE INDEX "ZaloConversation_oaId_lastMessageAt_idx" ON "ZaloConversation"("oaId", "lastMessageAt" DESC);
CREATE INDEX "ZaloConversation_lastMessageAt_idx" ON "ZaloConversation"("lastMessageAt" DESC);

CREATE TABLE "ZaloMessage" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "direction" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "zaloMsgId" TEXT,
    "sentAt" TIMESTAMP(3) NOT NULL,
    "agentUserId" TEXT,
    "agentName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ZaloMessage_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ZaloMessage_zaloMsgId_key" ON "ZaloMessage"("zaloMsgId");
CREATE INDEX "ZaloMessage_conversationId_sentAt_idx" ON "ZaloMessage"("conversationId", "sentAt");
CREATE INDEX "ZaloMessage_sentAt_idx" ON "ZaloMessage"("sentAt");

ALTER TABLE "ZaloMessage" ADD CONSTRAINT "ZaloMessage_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "ZaloConversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
