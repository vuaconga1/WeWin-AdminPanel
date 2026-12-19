ALTER TABLE "ZaloDeskConversation" ADD COLUMN "nickname" VARCHAR(100);

ALTER TABLE "ZaloDeskMessage"
  ADD COLUMN "sentByUserId" TEXT,
  ADD COLUMN "sentByName" TEXT;
