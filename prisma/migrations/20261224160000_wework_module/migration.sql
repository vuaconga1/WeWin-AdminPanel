-- Base-like work management module, independent from Workspace.

CREATE TYPE "WeworkSpaceKind" AS ENUM ('department', 'project');
CREATE TYPE "WeworkMemberRole" AS ENUM ('manager', 'member');
CREATE TYPE "WeworkTaskStatus" AS ENUM ('open', 'review', 'done', 'failed');
CREATE TYPE "WeworkCustomFieldType" AS ENUM ('text', 'number', 'date', 'select');
CREATE TYPE "WeworkRecurrenceCadence" AS ENUM ('week', 'month', 'quarter', 'year');
CREATE TYPE "WeworkViewLayout" AS ENUM ('table', 'gantt', 'calendar');

CREATE TABLE "WeworkSpace" (
    "id" TEXT NOT NULL,
    "kind" "WeworkSpaceKind" NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "ownerEmail" TEXT NOT NULL,
    "createdById" TEXT,
    "startDate" DATE,
    "dueDate" DATE,
    "archived" BOOLEAN NOT NULL DEFAULT false,
    "reviewEnabled" BOOLEAN NOT NULL DEFAULT false,
    "reviewByAssigner" BOOLEAN NOT NULL DEFAULT true,
    "reviewerEmails" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "reviewSlaHours" INTEGER,
    "allowPercent" BOOLEAN NOT NULL DEFAULT false,
    "membersSeeAll" BOOLEAN NOT NULL DEFAULT false,
    "allowAssigneeEdit" BOOLEAN NOT NULL DEFAULT false,
    "allowDelete" BOOLEAN NOT NULL DEFAULT true,
    "allowFail" BOOLEAN NOT NULL DEFAULT false,
    "versionToken" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "WeworkSpace_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "WeworkSpaceMember" (
    "spaceId" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "role" "WeworkMemberRole" NOT NULL DEFAULT 'member',
    CONSTRAINT "WeworkSpaceMember_pkey" PRIMARY KEY ("spaceId","email")
);

CREATE TABLE "WeworkTaskList" (
    "id" TEXT NOT NULL,
    "spaceId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    "closed" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "WeworkTaskList_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "WeworkTask" (
    "id" TEXT NOT NULL,
    "spaceId" TEXT NOT NULL,
    "listId" TEXT NOT NULL,
    "parentId" TEXT,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "createdById" TEXT,
    "assignerEmail" TEXT NOT NULL,
    "assigneeEmail" TEXT NOT NULL,
    "startDate" DATE,
    "dueDate" DATE,
    "dueTime" TEXT,
    "status" "WeworkTaskStatus" NOT NULL DEFAULT 'open',
    "starred" BOOLEAN NOT NULL DEFAULT false,
    "important" BOOLEAN NOT NULL DEFAULT false,
    "urgent" BOOLEAN NOT NULL DEFAULT false,
    "progressPercent" INTEGER NOT NULL DEFAULT 0,
    "resultText" TEXT NOT NULL DEFAULT '',
    "submittedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "reviewDueAt" TIMESTAMP(3),
    "versionToken" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "WeworkTask_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "WeworkTaskFollower" (
    "taskId" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    CONSTRAINT "WeworkTaskFollower_pkey" PRIMARY KEY ("taskId","email")
);

CREATE TABLE "WeworkChecklist" (
    "id" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "WeworkChecklist_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "WeworkChecklistItem" (
    "id" TEXT NOT NULL,
    "checklistId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "done" BOOLEAN NOT NULL DEFAULT false,
    "assigneeEmail" TEXT,
    "position" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "WeworkChecklistItem_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "WeworkComment" (
    "id" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "authorEmail" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "WeworkComment_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "WeworkActivity" (
    "id" TEXT NOT NULL,
    "spaceId" TEXT NOT NULL,
    "taskId" TEXT,
    "actorEmail" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "WeworkActivity_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "WeworkCustomField" (
    "id" TEXT NOT NULL,
    "spaceId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" "WeworkCustomFieldType" NOT NULL,
    "options" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "forResult" BOOLEAN NOT NULL DEFAULT false,
    "position" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "WeworkCustomField_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "WeworkCustomFieldValue" (
    "fieldId" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    CONSTRAINT "WeworkCustomFieldValue_pkey" PRIMARY KEY ("fieldId","taskId")
);

CREATE TABLE "WeworkAttachment" (
    "id" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "driveFileId" TEXT,
    "data" BYTEA NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "WeworkAttachment_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "WeworkTaskDependency" (
    "taskId" TEXT NOT NULL,
    "dependsOnId" TEXT NOT NULL,
    CONSTRAINT "WeworkTaskDependency_pkey" PRIMARY KEY ("taskId","dependsOnId")
);

CREATE TABLE "WeworkRecurrence" (
    "id" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "cadence" "WeworkRecurrenceCadence" NOT NULL,
    "nextRunAt" TIMESTAMP(3) NOT NULL,
    "lastRunAt" TIMESTAMP(3),
    "lastPeriod" TEXT NOT NULL DEFAULT '',
    "active" BOOLEAN NOT NULL DEFAULT true,
    CONSTRAINT "WeworkRecurrence_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "WeworkDelegation" (
    "fromEmail" TEXT NOT NULL,
    "toEmail" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "WeworkDelegation_pkey" PRIMARY KEY ("fromEmail","toEmail")
);

CREATE TABLE "WeworkTemplate" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" "WeworkSpaceKind" NOT NULL,
    "createdById" TEXT,
    "payload" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "WeworkTemplate_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "WeworkSavedView" (
    "id" TEXT NOT NULL,
    "userEmail" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "layout" "WeworkViewLayout" NOT NULL DEFAULT 'table',
    "scope" TEXT NOT NULL,
    "groupBy" TEXT NOT NULL DEFAULT 'due',
    "filters" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "WeworkSavedView_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "WeworkAssignmentMail" (
    "id" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "actor" TEXT NOT NULL,
    "taskName" TEXT NOT NULL,
    "due" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'assign',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "sendAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "WeworkAssignmentMail_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "WeworkSpace_kind_archived_name_idx" ON "WeworkSpace"("kind", "archived", "name");
CREATE INDEX "WeworkSpace_ownerEmail_idx" ON "WeworkSpace"("ownerEmail");
CREATE INDEX "WeworkSpace_archived_updatedAt_idx" ON "WeworkSpace"("archived", "updatedAt");
CREATE INDEX "WeworkSpaceMember_email_idx" ON "WeworkSpaceMember"("email");
CREATE INDEX "WeworkTaskList_spaceId_position_idx" ON "WeworkTaskList"("spaceId", "position");
CREATE INDEX "WeworkTask_spaceId_listId_status_dueDate_idx" ON "WeworkTask"("spaceId", "listId", "status", "dueDate");
CREATE INDEX "WeworkTask_assigneeEmail_status_dueDate_idx" ON "WeworkTask"("assigneeEmail", "status", "dueDate");
CREATE INDEX "WeworkTask_assignerEmail_status_idx" ON "WeworkTask"("assignerEmail", "status");
CREATE INDEX "WeworkTask_spaceId_updatedAt_idx" ON "WeworkTask"("spaceId", "updatedAt");
CREATE INDEX "WeworkTask_parentId_idx" ON "WeworkTask"("parentId");
CREATE INDEX "WeworkTask_createdById_idx" ON "WeworkTask"("createdById");
CREATE INDEX "WeworkTaskFollower_email_idx" ON "WeworkTaskFollower"("email");
CREATE INDEX "WeworkChecklist_taskId_position_idx" ON "WeworkChecklist"("taskId", "position");
CREATE INDEX "WeworkChecklistItem_checklistId_position_idx" ON "WeworkChecklistItem"("checklistId", "position");
CREATE INDEX "WeworkComment_taskId_createdAt_idx" ON "WeworkComment"("taskId", "createdAt");
CREATE INDEX "WeworkActivity_spaceId_createdAt_idx" ON "WeworkActivity"("spaceId", "createdAt");
CREATE INDEX "WeworkActivity_taskId_createdAt_idx" ON "WeworkActivity"("taskId", "createdAt");
CREATE INDEX "WeworkCustomField_spaceId_position_idx" ON "WeworkCustomField"("spaceId", "position");
CREATE INDEX "WeworkCustomFieldValue_taskId_idx" ON "WeworkCustomFieldValue"("taskId");
CREATE INDEX "WeworkAttachment_taskId_createdAt_idx" ON "WeworkAttachment"("taskId", "createdAt");
CREATE INDEX "WeworkTaskDependency_dependsOnId_idx" ON "WeworkTaskDependency"("dependsOnId");
CREATE UNIQUE INDEX "WeworkRecurrence_taskId_key" ON "WeworkRecurrence"("taskId");
CREATE INDEX "WeworkRecurrence_nextRunAt_idx" ON "WeworkRecurrence"("nextRunAt");
CREATE INDEX "WeworkRecurrence_active_nextRunAt_idx" ON "WeworkRecurrence"("active", "nextRunAt");
CREATE INDEX "WeworkDelegation_toEmail_idx" ON "WeworkDelegation"("toEmail");
CREATE INDEX "WeworkTemplate_kind_name_idx" ON "WeworkTemplate"("kind", "name");
CREATE INDEX "WeworkSavedView_userEmail_updatedAt_idx" ON "WeworkSavedView"("userEmail", "updatedAt");
CREATE UNIQUE INDEX "WeworkAssignmentMail_taskId_email_kind_key" ON "WeworkAssignmentMail"("taskId", "email", "kind");
CREATE INDEX "WeworkAssignmentMail_sendAt_id_idx" ON "WeworkAssignmentMail"("sendAt", "id");

ALTER TABLE "WeworkSpaceMember" ADD CONSTRAINT "WeworkSpaceMember_spaceId_fkey" FOREIGN KEY ("spaceId") REFERENCES "WeworkSpace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WeworkTaskList" ADD CONSTRAINT "WeworkTaskList_spaceId_fkey" FOREIGN KEY ("spaceId") REFERENCES "WeworkSpace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WeworkTask" ADD CONSTRAINT "WeworkTask_spaceId_fkey" FOREIGN KEY ("spaceId") REFERENCES "WeworkSpace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WeworkTask" ADD CONSTRAINT "WeworkTask_listId_fkey" FOREIGN KEY ("listId") REFERENCES "WeworkTaskList"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "WeworkTask" ADD CONSTRAINT "WeworkTask_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "WeworkTask"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "WeworkTaskFollower" ADD CONSTRAINT "WeworkTaskFollower_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "WeworkTask"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WeworkChecklist" ADD CONSTRAINT "WeworkChecklist_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "WeworkTask"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WeworkChecklistItem" ADD CONSTRAINT "WeworkChecklistItem_checklistId_fkey" FOREIGN KEY ("checklistId") REFERENCES "WeworkChecklist"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WeworkComment" ADD CONSTRAINT "WeworkComment_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "WeworkTask"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WeworkActivity" ADD CONSTRAINT "WeworkActivity_spaceId_fkey" FOREIGN KEY ("spaceId") REFERENCES "WeworkSpace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WeworkCustomField" ADD CONSTRAINT "WeworkCustomField_spaceId_fkey" FOREIGN KEY ("spaceId") REFERENCES "WeworkSpace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WeworkCustomFieldValue" ADD CONSTRAINT "WeworkCustomFieldValue_fieldId_fkey" FOREIGN KEY ("fieldId") REFERENCES "WeworkCustomField"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WeworkCustomFieldValue" ADD CONSTRAINT "WeworkCustomFieldValue_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "WeworkTask"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WeworkAttachment" ADD CONSTRAINT "WeworkAttachment_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "WeworkTask"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WeworkTaskDependency" ADD CONSTRAINT "WeworkTaskDependency_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "WeworkTask"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WeworkTaskDependency" ADD CONSTRAINT "WeworkTaskDependency_dependsOnId_fkey" FOREIGN KEY ("dependsOnId") REFERENCES "WeworkTask"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WeworkRecurrence" ADD CONSTRAINT "WeworkRecurrence_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "WeworkTask"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WeworkAssignmentMail" ADD CONSTRAINT "WeworkAssignmentMail_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "WeworkTask"("id") ON DELETE CASCADE ON UPDATE CASCADE;
