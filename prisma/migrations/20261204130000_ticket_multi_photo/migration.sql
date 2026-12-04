-- BugTicketAttachment: 1:1 -> 1:N (a ticket may carry several photos).
-- Existing rows keep their blob and get a generated id + position 0.
ALTER TABLE "BugTicketAttachment" ADD COLUMN "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text;

ALTER TABLE "BugTicketAttachment" ADD COLUMN "position" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "BugTicketAttachment" DROP CONSTRAINT "BugTicketAttachment_pkey";

ALTER TABLE "BugTicketAttachment" ADD CONSTRAINT "BugTicketAttachment_pkey" PRIMARY KEY ("id");

-- CreateIndex
CREATE INDEX "BugTicketAttachment_ticketId_position_idx" ON "BugTicketAttachment"("ticketId", "position");
