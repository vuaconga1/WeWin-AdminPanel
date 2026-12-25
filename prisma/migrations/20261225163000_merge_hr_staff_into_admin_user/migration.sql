-- Merge HrStaff into AdminUser so accounts and Workspace HR directory share one table.
ALTER TABLE "AdminUser"
  ADD COLUMN IF NOT EXISTS "position" TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS "hrTeams" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN IF NOT EXISTS "active" BOOLEAN NOT NULL DEFAULT true;

-- Preserve HR-maintained fields for matching panel accounts (case-insensitive email match).
WITH hr_src AS (
  SELECT DISTINCT ON (LOWER(TRIM("email")))
    LOWER(TRIM("email")) AS email_key,
    "fullName",
    "position",
    "hrTeams",
    "active"
  FROM "HrStaff"
  ORDER BY LOWER(TRIM("email")), "active" DESC, "updatedAt" DESC
)
UPDATE "AdminUser" u
SET
  "position" = CASE
    WHEN COALESCE(TRIM(s."position"), '') <> '' THEN s."position"
    ELSE u."position"
  END,
  "hrTeams" = CASE
    WHEN COALESCE(array_length(s."hrTeams", 1), 0) > 0 THEN s."hrTeams"
    ELSE u."hrTeams"
  END,
  "active" = s."active",
  "fullName" = CASE
    WHEN COALESCE(TRIM(u."fullName"), '') = '' AND COALESCE(TRIM(s."fullName"), '') <> '' THEN s."fullName"
    ELSE u."fullName"
  END
FROM hr_src s
WHERE LOWER(TRIM(u."email")) = s.email_key;

-- Fail safely (rolling back DDL in transaction) if active HR-only rows exist with no matching AdminUser.
DO $$
DECLARE
  orphan_count integer;
  orphan_emails text;
BEGIN
  SELECT COUNT(*), STRING_AGG(s."email", ', ' ORDER BY s."email")
  INTO orphan_count, orphan_emails
  FROM "HrStaff" s
  WHERE s."active" = true
    AND NOT EXISTS (
      SELECT 1 FROM "AdminUser" u
      WHERE LOWER(TRIM(u."email")) = LOWER(TRIM(s."email"))
    );
  IF orphan_count > 0 THEN
    RAISE EXCEPTION 'Cannot drop HrStaff: % active row(s) have no matching AdminUser (%). Create or link accounts (or deactivate them) first.', orphan_count, orphan_emails;
  END IF;
END $$;

DROP TABLE "HrStaff";

CREATE INDEX IF NOT EXISTS "AdminUser_active_fullName_idx"
  ON "AdminUser"("active", "fullName");
