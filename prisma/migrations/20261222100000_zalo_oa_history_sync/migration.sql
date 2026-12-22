-- AlterTable
ALTER TABLE "ZaloOaCredential"
  ADD COLUMN "historySyncedAt" TIMESTAMP(3),
  ADD COLUMN "lastHistorySyncAt" TIMESTAMP(3),
  ADD COLUMN "lastHistorySyncInserted" INTEGER NOT NULL DEFAULT 0;
