-- Hot list: filter by role then newest first.
CREATE INDEX IF NOT EXISTS "AdminUser_role_createdAt_idx" ON "AdminUser"("role", "createdAt");

-- Newest-first lists without role filter.
CREATE INDEX IF NOT EXISTS "AdminUser_createdAt_idx" ON "AdminUser"("createdAt");
