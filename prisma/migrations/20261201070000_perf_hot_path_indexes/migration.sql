-- Hot-path indexes for AdminPanel list / search / dashboard queries.
-- Equality filters first, then sort keys. Trigram GIN for ILIKE contains.

CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- PlacementAttempt: source + branch + newest-first lists
CREATE INDEX IF NOT EXISTS "PlacementAttempt_source_branch_finishedAt_idx"
  ON "PlacementAttempt"("source", "branch", "finishedAt");

-- PlacementAttempt: ILIKE search on student name / external id
CREATE INDEX IF NOT EXISTS "PlacementAttempt_studentName_trgm_idx"
  ON "PlacementAttempt" USING GIN ("studentName" gin_trgm_ops);

CREATE INDEX IF NOT EXISTS "PlacementAttempt_externalId_trgm_idx"
  ON "PlacementAttempt" USING GIN ("externalId" gin_trgm_ops);

-- AdminAuthEvent: ILIKE search
CREATE INDEX IF NOT EXISTS "AdminAuthEvent_username_trgm_idx"
  ON "AdminAuthEvent" USING GIN ("username" gin_trgm_ops);

CREATE INDEX IF NOT EXISTS "AdminAuthEvent_email_trgm_idx"
  ON "AdminAuthEvent" USING GIN ("email" gin_trgm_ops);

-- FastbotsConversation: default list order + ILIKE search
CREATE INDEX IF NOT EXISTS "FastbotsConversation_startedAt_updatedAt_idx"
  ON "FastbotsConversation"("startedAt", "updatedAt");

CREATE INDEX IF NOT EXISTS "FastbotsConversation_contactName_trgm_idx"
  ON "FastbotsConversation" USING GIN ("contactName" gin_trgm_ops);

CREATE INDEX IF NOT EXISTS "FastbotsConversation_contactEmail_trgm_idx"
  ON "FastbotsConversation" USING GIN ("contactEmail" gin_trgm_ops);

-- HrStaff: active directory sorted by name
CREATE INDEX IF NOT EXISTS "HrStaff_active_fullName_idx"
  ON "HrStaff"("active", "fullName");

-- WorkspaceProject: team filter then due date
CREATE INDEX IF NOT EXISTS "WorkspaceProject_teamId_dueDate_idx"
  ON "WorkspaceProject"("teamId", "dueDate");
