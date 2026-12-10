-- Optional media on OA messages (sticker / image URLs from webhook)
ALTER TABLE "ZaloMessage" ADD COLUMN "mediaType" TEXT;
ALTER TABLE "ZaloMessage" ADD COLUMN "mediaUrl" TEXT;
