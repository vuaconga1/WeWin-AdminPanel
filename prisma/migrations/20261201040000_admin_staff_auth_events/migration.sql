-- AlterEnum
ALTER TYPE "AdminRole" ADD VALUE 'STAFF';

-- CreateEnum
CREATE TYPE "AdminAuthEventType" AS ENUM ('LOGIN', 'LOGOUT', 'LOGIN_FAILED');

-- CreateTable
CREATE TABLE "AdminAuthEvent" (
    "id" TEXT NOT NULL,
    "userId" TEXT,
    "username" TEXT,
    "email" TEXT,
    "event" "AdminAuthEventType" NOT NULL,
    "ip" TEXT,
    "userAgent" TEXT,
    "detail" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AdminAuthEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AdminAuthEvent_createdAt_idx" ON "AdminAuthEvent"("createdAt");

-- CreateIndex
CREATE INDEX "AdminAuthEvent_userId_createdAt_idx" ON "AdminAuthEvent"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "AdminAuthEvent_event_createdAt_idx" ON "AdminAuthEvent"("event", "createdAt");

-- AddForeignKey
ALTER TABLE "AdminAuthEvent" ADD CONSTRAINT "AdminAuthEvent_userId_fkey" FOREIGN KEY ("userId") REFERENCES "AdminUser"("id") ON DELETE SET NULL ON UPDATE CASCADE;
