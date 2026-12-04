-- Additional hot-path composite & trigram indexes for Fastbots chats,
-- Workspace open-task notices, Tickets filtering, and Feature grouping.

CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- FastbotsConversation: combined status + channel filter with newest-first sort
CREATE INDEX IF NOT EXISTS "FastbotsConversation_status_channel_startedAt_updatedAt_idx"
  ON "FastbotsConversation"("status", "channel", "startedAt", "updatedAt");

-- FastbotsConversation: complete pg_trgm coverage for all 6 ILIKE OR branches
CREATE INDEX IF NOT EXISTS "FastbotsConversation_externalId_trgm_idx"
  ON "FastbotsConversation" USING GIN ("externalId" gin_trgm_ops);

CREATE INDEX IF NOT EXISTS "FastbotsConversation_contactPhone_trgm_idx"
  ON "FastbotsConversation" USING GIN ("contactPhone" gin_trgm_ops);

CREATE INDEX IF NOT EXISTS "FastbotsConversation_lastMessage_trgm_idx"
  ON "FastbotsConversation" USING GIN ("lastMessage" gin_trgm_ops);

CREATE INDEX IF NOT EXISTS "FastbotsConversation_channel_trgm_idx"
  ON "FastbotsConversation" USING GIN ("channel" gin_trgm_ops);

-- WorkspaceTask: open tasks sorted by dueDate (my-tasks / sidebar notices)
CREATE INDEX IF NOT EXISTS "WorkspaceTask_status_dueDate_idx"
  ON "WorkspaceTask"("status", "dueDate");

-- BugTicket: combined team + status + month/newest-first list
CREATE INDEX IF NOT EXISTS "BugTicket_team_status_createdAt_idx"
  ON "BugTicket"("team", "status", "createdAt");

-- FeatureAnnouncement: groupBy(system) for sidebar unread notices
CREATE INDEX IF NOT EXISTS "FeatureAnnouncement_system_idx"
  ON "FeatureAnnouncement"("system");
