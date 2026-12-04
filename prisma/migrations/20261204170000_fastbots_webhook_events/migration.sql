-- CreateTable
CREATE TABLE "FastbotsWebhookEvent" (
    "id" TEXT NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "outcome" TEXT NOT NULL,
    "eventType" TEXT,
    "externalId" TEXT,
    "channel" TEXT,
    "bodyBytes" INTEGER,
    "upserted" INTEGER,
    "skipped" INTEGER,
    "ipHash" TEXT,

    CONSTRAINT "FastbotsWebhookEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "FastbotsWebhookEvent_receivedAt_idx" ON "FastbotsWebhookEvent"("receivedAt");

-- CreateIndex
CREATE INDEX "FastbotsWebhookEvent_outcome_receivedAt_idx" ON "FastbotsWebhookEvent"("outcome", "receivedAt");
