-- EPES-WeWIN: support COUNT(DISTINCT studentName) by source on dashboard,
-- and live academic overview filters (period, section, branch).

CREATE INDEX IF NOT EXISTS "PlacementAttempt_source_studentName_idx"
  ON "PlacementAttempt" ("source", "studentName");

CREATE INDEX IF NOT EXISTS "wewin_academic_snapshot_period_section_branch_idx"
  ON "wewin_academic_snapshot" ("period", "section", "branch");
