-- CreateEnum
CREATE TYPE "TicketStatus" AS ENUM ('open', 'review', 'fixed', 'user_error');

-- CreateEnum
CREATE TYPE "TicketPriority" AS ENUM ('normal', 'high', 'urgent');

-- CreateTable
CREATE TABLE "BugTicket" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "system" TEXT NOT NULL,
    "team" TEXT NOT NULL,
    "branch" TEXT NOT NULL DEFAULT 'NTL',
    "reporterId" TEXT,
    "reporterName" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "priority" "TicketPriority" NOT NULL DEFAULT 'normal',
    "status" "TicketStatus" NOT NULL DEFAULT 'open',
    "owner" TEXT,
    "resolution" TEXT NOT NULL DEFAULT '',
    "hasPhoto" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BugTicket_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BugTicketAttachment" (
    "ticketId" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "data" BYTEA NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BugTicketAttachment_pkey" PRIMARY KEY ("ticketId")
);

-- CreateTable
CREATE TABLE "BugTicketHistory" (
    "id" TEXT NOT NULL,
    "ticketId" TEXT NOT NULL,
    "status" "TicketStatus" NOT NULL,
    "owner" TEXT,
    "note" TEXT NOT NULL DEFAULT '',
    "actorName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BugTicketHistory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FeatureAnnouncement" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "system" TEXT NOT NULL,
    "version" TEXT NOT NULL DEFAULT '',
    "effectiveDate" DATE NOT NULL,
    "authorId" TEXT,
    "authorName" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "guide" TEXT NOT NULL DEFAULT '',
    "url" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FeatureAnnouncement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FeatureRead" (
    "announcementId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "readAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FeatureRead_pkey" PRIMARY KEY ("announcementId","userId")
);

-- CreateIndex
CREATE UNIQUE INDEX "BugTicket_code_key" ON "BugTicket"("code");

-- CreateIndex
CREATE INDEX "BugTicket_createdAt_idx" ON "BugTicket"("createdAt");

-- CreateIndex
CREATE INDEX "BugTicket_status_createdAt_idx" ON "BugTicket"("status", "createdAt");

-- CreateIndex
CREATE INDEX "BugTicket_team_createdAt_idx" ON "BugTicket"("team", "createdAt");

-- CreateIndex
CREATE INDEX "BugTicket_reporterId_createdAt_idx" ON "BugTicket"("reporterId", "createdAt");

-- CreateIndex
CREATE INDEX "BugTicket_title_trgm_idx" ON "BugTicket" USING GIN ("title" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "BugTicket_code_trgm_idx" ON "BugTicket" USING GIN ("code" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "BugTicket_system_trgm_idx" ON "BugTicket" USING GIN ("system" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "BugTicket_reporterName_trgm_idx" ON "BugTicket" USING GIN ("reporterName" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "BugTicket_owner_trgm_idx" ON "BugTicket" USING GIN ("owner" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "BugTicketHistory_ticketId_createdAt_idx" ON "BugTicketHistory"("ticketId", "createdAt");

-- CreateIndex
CREATE INDEX "FeatureAnnouncement_createdAt_idx" ON "FeatureAnnouncement"("createdAt");

-- CreateIndex
CREATE INDEX "FeatureRead_userId_idx" ON "FeatureRead"("userId");

-- AddForeignKey
ALTER TABLE "BugTicketAttachment" ADD CONSTRAINT "BugTicketAttachment_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "BugTicket"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BugTicketHistory" ADD CONSTRAINT "BugTicketHistory_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "BugTicket"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FeatureRead" ADD CONSTRAINT "FeatureRead_announcementId_fkey" FOREIGN KEY ("announcementId") REFERENCES "FeatureAnnouncement"("id") ON DELETE CASCADE ON UPDATE CASCADE;
