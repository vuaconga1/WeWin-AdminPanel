-- Per-user watermark for sidebar unseen badges (visit Tickets → mark bugs seen).
CREATE TABLE "SidebarNoticeCursor" (
    "userId" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "seenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SidebarNoticeCursor_pkey" PRIMARY KEY ("userId","channel")
);

CREATE INDEX "SidebarNoticeCursor_channel_seenAt_idx" ON "SidebarNoticeCursor"("channel", "seenAt");
