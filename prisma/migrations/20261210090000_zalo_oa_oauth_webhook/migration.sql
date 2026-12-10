-- Zalo OA OAuth tokens + PKCE state + webhook audit
CREATE TABLE "ZaloOaCredential" (
    "id" TEXT NOT NULL,
    "oaId" TEXT NOT NULL,
    "accessTokenEncrypted" TEXT NOT NULL,
    "refreshTokenEncrypted" TEXT NOT NULL,
    "accessTokenExpiresAt" TIMESTAMP(3) NOT NULL,
    "scope" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ZaloOaCredential_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ZaloOaCredential_oaId_idx" ON "ZaloOaCredential"("oaId");
CREATE INDEX "ZaloOaCredential_accessTokenExpiresAt_idx" ON "ZaloOaCredential"("accessTokenExpiresAt");

CREATE TABLE "ZaloOAuthState" (
    "state" TEXT NOT NULL,
    "codeVerifier" TEXT NOT NULL,
    "createdById" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ZaloOAuthState_pkey" PRIMARY KEY ("state")
);

CREATE INDEX "ZaloOAuthState_expiresAt_idx" ON "ZaloOAuthState"("expiresAt");

CREATE TABLE "ZaloWebhookEvent" (
    "id" TEXT NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "outcome" TEXT NOT NULL,
    "eventName" TEXT,
    "oaId" TEXT,
    "senderId" TEXT,
    "msgId" TEXT,
    "bodyBytes" INTEGER,
    "ipHash" TEXT,

    CONSTRAINT "ZaloWebhookEvent_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ZaloWebhookEvent_receivedAt_idx" ON "ZaloWebhookEvent"("receivedAt");
CREATE INDEX "ZaloWebhookEvent_outcome_receivedAt_idx" ON "ZaloWebhookEvent"("outcome", "receivedAt");
CREATE INDEX "ZaloWebhookEvent_eventName_receivedAt_idx" ON "ZaloWebhookEvent"("eventName", "receivedAt");
