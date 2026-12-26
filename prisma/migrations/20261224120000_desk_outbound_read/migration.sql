-- Clear stale badges only where the latest stored message was sent by this nick.
UPDATE "ZaloDeskConversation" AS c
SET "unreadCount" = 0, "updatedAt" = CURRENT_TIMESTAMP
WHERE c."unreadCount" > 0
  AND (
    SELECT m.direction
    FROM "ZaloDeskMessage" AS m
    WHERE m."conversationId" = c.id
    ORDER BY m."sentAt" DESC, m."createdAt" DESC, m.id DESC
    LIMIT 1
  ) = 'OUT';
