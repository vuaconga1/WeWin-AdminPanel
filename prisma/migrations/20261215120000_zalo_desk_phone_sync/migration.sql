-- Phone backup sync markers (ZDB import). Not a hot filter — no extra index.
ALTER TABLE "ZaloDeskAccount" ADD COLUMN IF NOT EXISTS "lastPhoneSyncAt" TIMESTAMP(3);
ALTER TABLE "ZaloDeskAccount" ADD COLUMN IF NOT EXISTS "lastPhoneSyncInserted" INTEGER;
