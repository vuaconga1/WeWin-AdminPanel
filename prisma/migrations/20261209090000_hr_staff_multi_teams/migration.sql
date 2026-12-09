-- Allow one HrStaff row to belong to multiple HR teams.
ALTER TABLE "HrStaff" ALTER COLUMN "hrTeam" DROP DEFAULT;

ALTER TABLE "HrStaff"
  ALTER COLUMN "hrTeam" TYPE TEXT[]
  USING (
    CASE
      WHEN "hrTeam" IS NULL OR btrim("hrTeam") = '' THEN ARRAY[]::TEXT[]
      ELSE ARRAY[btrim("hrTeam")]::TEXT[]
    END
  );

ALTER TABLE "HrStaff" RENAME COLUMN "hrTeam" TO "hrTeams";

ALTER TABLE "HrStaff" ALTER COLUMN "hrTeams" SET DEFAULT ARRAY[]::TEXT[];
