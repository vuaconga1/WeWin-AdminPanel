ALTER TABLE "ZaloDeskConversation" ADD COLUMN "lastPreviewAuthor" VARCHAR(120);

-- Match the same message as the stored preview, using (conversationId, sentAt).
WITH previews AS (
  SELECT c.id, c."lastMessageAt",
    CASE WHEN m.direction = 'OUT' THEN 'Bạn'
         WHEN c."threadType" = 'GROUP' AND trim(m."fromName") !~* '^([0-9]{6,}|unknown|me)$'
           THEN left(nullif(trim(m."fromName"), ''), 120)
    END AS author,
    CASE WHEN m."mediaType" = 'file' AND c."lastPreview" = left(m.body, 500)
              AND m.body !~* '^\[file\]'
         THEN left('[File] ' || m.body, 500)
    END AS file_preview
  FROM "ZaloDeskConversation" c
  CROSS JOIN LATERAL (
    SELECT direction, "fromName", "mediaType", body
    FROM "ZaloDeskMessage"
    WHERE "conversationId" = c.id AND "sentAt" = c."lastMessageAt"
    ORDER BY "createdAt" DESC, id DESC
    LIMIT 1
  ) m
  WHERE c."lastPreview" <> ''
)
UPDATE "ZaloDeskConversation" c
SET "lastPreviewAuthor" = p.author,
    "lastPreview" = coalesce(p.file_preview, c."lastPreview"),
    "updatedAt" = CURRENT_TIMESTAMP
FROM previews p
WHERE c.id = p.id AND c."lastMessageAt" = p."lastMessageAt"
  AND (p.author IS NOT NULL OR p.file_preview IS NOT NULL);
