-- AlterTable
ALTER TABLE "AdminUser" ADD COLUMN     "hiddenPages" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

-- CreateTable
CREATE TABLE "WorkspaceAssignmentMail" (
    "id" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "actor" TEXT NOT NULL,
    "taskName" TEXT NOT NULL,
    "due" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "sendAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WorkspaceAssignmentMail_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "WorkspaceAssignmentMail_sendAt_id_idx" ON "WorkspaceAssignmentMail"("sendAt", "id");

-- CreateIndex
CREATE UNIQUE INDEX "WorkspaceAssignmentMail_taskId_email_key" ON "WorkspaceAssignmentMail"("taskId", "email");

-- AddForeignKey
ALTER TABLE "WorkspaceAssignmentMail" ADD CONSTRAINT "WorkspaceAssignmentMail_taskId_email_fkey" FOREIGN KEY ("taskId", "email") REFERENCES "WorkspaceTaskAssignee"("taskId", "email") ON DELETE CASCADE ON UPDATE CASCADE;
