-- OA user display name + avatar from user/detail API
ALTER TABLE "ZaloConversation" ADD COLUMN "avatarUrl" TEXT;
ALTER TABLE "ZaloConversation" ADD COLUMN "profileFetchedAt" TIMESTAMP(3);
