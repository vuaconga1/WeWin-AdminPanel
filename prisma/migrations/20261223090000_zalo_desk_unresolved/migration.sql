ALTER TABLE "ZaloDeskConversation" ADD COLUMN "unresolved" BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX "ZaloDeskConversation_accountId_unresolved_id_idx"
ON "ZaloDeskConversation" ("accountId", "unresolved", "id");
