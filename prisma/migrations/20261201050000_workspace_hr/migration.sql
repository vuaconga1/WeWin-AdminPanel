-- CreateEnum
CREATE TYPE "WorkspaceTaskStatus" AS ENUM ('todo', 'doing', 'blocked', 'done');

-- CreateEnum
CREATE TYPE "WorkspaceTaskPriority" AS ENUM ('normal', 'high', 'urgent');

-- CreateTable
CREATE TABLE "WorkspaceSetting" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "reportHour" INTEGER NOT NULL DEFAULT 8,
    "reportMinute" INTEGER NOT NULL DEFAULT 30,
    "reportRecipientEmails" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "workspaceAdminEmails" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkspaceSetting_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HrStaff" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "fullName" TEXT NOT NULL,
    "position" TEXT NOT NULL DEFAULT '',
    "hrTeam" TEXT NOT NULL DEFAULT '',
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "syncedAt" TIMESTAMP(3),

    CONSTRAINT "HrStaff_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkspaceTeam" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "leaderEmail" TEXT NOT NULL,
    "versionToken" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkspaceTeam_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkspaceProject" (
    "id" TEXT NOT NULL,
    "teamId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "startDate" DATE NOT NULL,
    "dueDate" DATE NOT NULL,
    "versionToken" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkspaceProject_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkspaceProjectMember" (
    "projectId" TEXT NOT NULL,
    "email" TEXT NOT NULL,

    CONSTRAINT "WorkspaceProjectMember_pkey" PRIMARY KEY ("projectId","email")
);

-- CreateTable
CREATE TABLE "WorkspaceTask" (
    "id" TEXT NOT NULL,
    "teamId" TEXT NOT NULL,
    "projectId" TEXT,
    "parentId" TEXT,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "status" "WorkspaceTaskStatus" NOT NULL DEFAULT 'todo',
    "priority" "WorkspaceTaskPriority" NOT NULL DEFAULT 'normal',
    "startDate" DATE NOT NULL,
    "dueDate" DATE NOT NULL,
    "versionToken" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkspaceTask_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkspaceTaskAssignee" (
    "taskId" TEXT NOT NULL,
    "email" TEXT NOT NULL,

    CONSTRAINT "WorkspaceTaskAssignee_pkey" PRIMARY KEY ("taskId","email")
);

-- CreateTable
CREATE TABLE "WorkspaceTaskCompletion" (
    "id" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "completedAt" TIMESTAMP(3) NOT NULL,
    "leaderEmail" TEXT NOT NULL,
    "teamId" TEXT NOT NULL,
    "teamName" TEXT NOT NULL,
    "projectName" TEXT NOT NULL DEFAULT '',
    "taskName" TEXT NOT NULL,
    "assignees" TEXT[],
    "dueDate" DATE NOT NULL,
    "actorEmail" TEXT NOT NULL,
    "emailSentAt" TIMESTAMP(3),

    CONSTRAINT "WorkspaceTaskCompletion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkspaceWeeklyDispatch" (
    "id" TEXT NOT NULL,
    "sentAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkspaceWeeklyDispatch_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "HrStaff_email_key" ON "HrStaff"("email");
CREATE INDEX "HrStaff_active_idx" ON "HrStaff"("active");
CREATE INDEX "HrStaff_fullName_idx" ON "HrStaff"("fullName");
CREATE INDEX "WorkspaceTeam_leaderEmail_idx" ON "WorkspaceTeam"("leaderEmail");
CREATE INDEX "WorkspaceTeam_name_idx" ON "WorkspaceTeam"("name");
CREATE INDEX "WorkspaceProject_teamId_idx" ON "WorkspaceProject"("teamId");
CREATE INDEX "WorkspaceProject_dueDate_idx" ON "WorkspaceProject"("dueDate");
CREATE INDEX "WorkspaceProjectMember_email_idx" ON "WorkspaceProjectMember"("email");
CREATE INDEX "WorkspaceTask_teamId_status_dueDate_idx" ON "WorkspaceTask"("teamId", "status", "dueDate");
CREATE INDEX "WorkspaceTask_projectId_idx" ON "WorkspaceTask"("projectId");
CREATE INDEX "WorkspaceTask_parentId_idx" ON "WorkspaceTask"("parentId");
CREATE INDEX "WorkspaceTask_dueDate_idx" ON "WorkspaceTask"("dueDate");
CREATE INDEX "WorkspaceTaskAssignee_email_idx" ON "WorkspaceTaskAssignee"("email");
CREATE INDEX "WorkspaceTaskCompletion_taskId_completedAt_idx" ON "WorkspaceTaskCompletion"("taskId", "completedAt");
CREATE INDEX "WorkspaceTaskCompletion_emailSentAt_idx" ON "WorkspaceTaskCompletion"("emailSentAt");
CREATE INDEX "WorkspaceTaskCompletion_teamId_completedAt_idx" ON "WorkspaceTaskCompletion"("teamId", "completedAt");
CREATE INDEX "WorkspaceWeeklyDispatch_sentAt_idx" ON "WorkspaceWeeklyDispatch"("sentAt");

-- AddForeignKey
ALTER TABLE "WorkspaceProject" ADD CONSTRAINT "WorkspaceProject_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "WorkspaceTeam"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WorkspaceProjectMember" ADD CONSTRAINT "WorkspaceProjectMember_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "WorkspaceProject"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WorkspaceTask" ADD CONSTRAINT "WorkspaceTask_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "WorkspaceTeam"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WorkspaceTask" ADD CONSTRAINT "WorkspaceTask_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "WorkspaceProject"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "WorkspaceTask" ADD CONSTRAINT "WorkspaceTask_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "WorkspaceTask"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "WorkspaceTaskAssignee" ADD CONSTRAINT "WorkspaceTaskAssignee_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "WorkspaceTask"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WorkspaceTaskCompletion" ADD CONSTRAINT "WorkspaceTaskCompletion_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "WorkspaceTask"("id") ON DELETE CASCADE ON UPDATE CASCADE;
