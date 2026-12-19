ALTER TABLE "ClassAssignment" ADD COLUMN "lastReadAt" TIMESTAMP(3),
    ADD COLUMN "readFailures" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "retryReadAt" TIMESTAMP(3),
    ADD COLUMN "readIssue" TEXT;
UPDATE "ClassAssignment" SET "lastReadAt" = "dataAt" WHERE "dataAt" IS NOT NULL;
CREATE INDEX "ClassAssignment_branch_active_retryReadAt_idx" ON "ClassAssignment"("branch","active","retryReadAt");
CREATE INDEX "ClassSyncJob_branch_kind_actor_createdAt_idx" ON "ClassSyncJob"("branch","kind","actor","createdAt");
CREATE INDEX "ClassSyncJob_branch_kind_state_idx" ON "ClassSyncJob"("branch","kind","state");
