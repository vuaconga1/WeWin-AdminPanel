-- Optional background hex color (#RRGGBB) for Workspace project cards.
ALTER TABLE "WorkspaceProject"
  ADD COLUMN IF NOT EXISTS "bgColor" VARCHAR(7);
