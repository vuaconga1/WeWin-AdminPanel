-- CreateTable
CREATE TABLE "TeachingIdentity" (
    "name" TEXT NOT NULL,
    "scope" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "assignedBy" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TeachingIdentity_pkey" PRIMARY KEY ("name","scope")
);

-- CreateTable
CREATE TABLE "ClassAssignment" (
    "id" TEXT NOT NULL,
    "branch" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "profileId" TEXT NOT NULL,
    "staff" JSONB NOT NULL,
    "grants" JSONB NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "mode" TEXT NOT NULL,
    "observedAt" TIMESTAMP(3) NOT NULL,
    "dataAt" TIMESTAMP(3),
    "openedAt" TIMESTAMP(3),
    "snapshot" JSONB,
    "issue" TEXT,

    CONSTRAINT "ClassAssignment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ClassSession" (
    "classId" TEXT NOT NULL,
    "unit" TEXT NOT NULL,
    "locked" BOOLEAN NOT NULL DEFAULT false,
    "edition" INTEGER NOT NULL DEFAULT 0,
    "reason" TEXT,

    CONSTRAINT "ClassSession_pkey" PRIMARY KEY ("classId","unit")
);

-- CreateTable
CREATE TABLE "ClassDraft" (
    "classId" TEXT NOT NULL,
    "patches" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ClassDraft_pkey" PRIMARY KEY ("classId")
);

-- CreateTable
CREATE TABLE "ClassSyncJob" (
    "id" TEXT NOT NULL,
    "branch" TEXT NOT NULL,
    "classId" TEXT NOT NULL,
    "actor" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'PENDING',
    "payload" JSONB NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "availableAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lease" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ClassSyncJob_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ClassPublication" (
    "id" TEXT NOT NULL,
    "classId" TEXT NOT NULL,
    "unit" TEXT NOT NULL,
    "edition" INTEGER NOT NULL,
    "actor" TEXT NOT NULL,
    "snapshot" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ClassPublication_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ClassDelivery" (
    "publicationId" TEXT NOT NULL,
    "recipient" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "detail" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ClassDelivery_pkey" PRIMARY KEY ("publicationId","recipient","channel")
);

-- CreateTable
CREATE TABLE "ClassAuditLog" (
    "id" TEXT NOT NULL,
    "classId" TEXT NOT NULL,
    "actor" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "detail" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ClassAuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ClassWebRequest" (
    "branch" TEXT NOT NULL,
    "directoryAt" TIMESTAMP(3),
    "nonces" JSONB NOT NULL,

    CONSTRAINT "ClassWebRequest_pkey" PRIMARY KEY ("branch")
);

-- CreateIndex
CREATE INDEX "ClassAssignment_branch_active_observedAt_idx" ON "ClassAssignment"("branch", "active", "observedAt");

-- CreateIndex
CREATE INDEX "ClassAssignment_active_openedAt_idx" ON "ClassAssignment"("active", "openedAt");

-- CreateIndex
CREATE UNIQUE INDEX "ClassAssignment_branch_profileId_key" ON "ClassAssignment"("branch", "profileId");

-- CreateIndex
CREATE INDEX "ClassSyncJob_branch_state_availableAt_idx" ON "ClassSyncJob"("branch", "state", "availableAt");

-- CreateIndex
CREATE INDEX "ClassSyncJob_classId_state_idx" ON "ClassSyncJob"("classId", "state");

-- CreateIndex
CREATE INDEX "ClassPublication_classId_createdAt_idx" ON "ClassPublication"("classId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ClassPublication_classId_unit_edition_key" ON "ClassPublication"("classId", "unit", "edition");

-- CreateIndex
CREATE INDEX "ClassDelivery_state_updatedAt_idx" ON "ClassDelivery"("state", "updatedAt");

-- CreateIndex
CREATE INDEX "ClassAuditLog_classId_createdAt_idx" ON "ClassAuditLog"("classId", "createdAt");
