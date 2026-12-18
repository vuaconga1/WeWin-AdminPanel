ALTER TABLE "WorkspaceTask" ADD COLUMN "dueTime" TEXT, ADD COLUMN "notificationTeams" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[], ADD COLUMN "submittedAt" TIMESTAMP(3);
-- Historical completion events were final, not approval requests.
UPDATE "WorkspaceTaskCompletion" SET "emailSentAt" = CURRENT_TIMESTAMP WHERE "emailSentAt" IS NULL;
ALTER TABLE "WorkspaceTaskCompletion" ADD COLUMN "mailAttempts" INTEGER NOT NULL DEFAULT 0, ADD COLUMN "mailSendAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
CREATE INDEX "WorkspaceTaskCompletion_emailSentAt_mailSendAt_idx" ON "WorkspaceTaskCompletion"("emailSentAt", "mailSendAt");
ALTER TABLE "WorkspaceTask" ADD COLUMN "notificationEmails" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
CREATE INDEX "WorkspaceTask_notificationEmails_idx" ON "WorkspaceTask" USING GIN ("notificationEmails");
ALTER TABLE "WorkspaceAssignmentMail" DROP CONSTRAINT "WorkspaceAssignmentMail_taskId_email_fkey";
ALTER TABLE "WorkspaceAssignmentMail" ADD CONSTRAINT "WorkspaceAssignmentMail_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "WorkspaceTask"("id") ON DELETE CASCADE ON UPDATE CASCADE;
