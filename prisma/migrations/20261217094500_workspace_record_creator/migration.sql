-- Older records retain their existing team and assignment visibility.
ALTER TABLE "WorkspaceProject" ADD COLUMN "createdById" TEXT;
ALTER TABLE "WorkspaceTask" ADD COLUMN "createdById" TEXT;
