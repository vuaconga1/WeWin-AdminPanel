-- AdminUser campus (cơ sở): NTL | XVNT — optional for existing rows.
ALTER TABLE "AdminUser" ADD COLUMN "campus" "PlacementBranch";

CREATE INDEX "AdminUser_campus_idx" ON "AdminUser"("campus");
