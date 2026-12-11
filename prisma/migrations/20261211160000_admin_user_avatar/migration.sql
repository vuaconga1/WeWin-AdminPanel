-- Self-service profile avatar (small image bytes on AdminUser).
ALTER TABLE "AdminUser" ADD COLUMN "avatarData" BYTEA;
ALTER TABLE "AdminUser" ADD COLUMN "avatarMimeType" TEXT;
ALTER TABLE "AdminUser" ADD COLUMN "avatarUpdatedAt" TIMESTAMP(3);
