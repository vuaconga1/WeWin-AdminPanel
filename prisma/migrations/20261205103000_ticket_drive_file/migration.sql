-- Store Google Drive file ids for ticket screenshots (blobs optional for Drive-backed rows).
ALTER TABLE "BugTicketAttachment" ADD COLUMN "driveFileId" TEXT;

CREATE UNIQUE INDEX "BugTicketAttachment_driveFileId_key" ON "BugTicketAttachment"("driveFileId");

-- Empty bytea for Drive-backed rows; keep NOT NULL to avoid rewriting existing blobs.
-- Application writes data = '\x' when driveFileId is set.
