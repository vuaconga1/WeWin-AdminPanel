-- Backfill CS 48h window from existing inbound OA messages.
UPDATE "ZaloConversation" AS c
SET "lastInboundAt" = inbound.max_sent
FROM (
  SELECT "conversationId", MAX("sentAt") AS max_sent
  FROM "ZaloMessage"
  WHERE "direction" = 'inbound'
  GROUP BY "conversationId"
) AS inbound
WHERE c.id = inbound."conversationId"
  AND c."lastInboundAt" IS NULL;
