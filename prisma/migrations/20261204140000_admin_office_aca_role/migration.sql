-- Rename STAFF to OFFICE (same permissions) and add ACA role.
-- ACA is a panel operator without Sale Pipeline / /admin / /accounts access.
ALTER TYPE "AdminRole" RENAME VALUE 'STAFF' TO 'OFFICE';
ALTER TYPE "AdminRole" ADD VALUE 'ACA';
