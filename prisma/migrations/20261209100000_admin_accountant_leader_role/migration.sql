-- Add ACCOUNTANT (Sale Pipeline only) and LEADER (full panel except /admin*).
ALTER TYPE "AdminRole" ADD VALUE 'ACCOUNTANT';
ALTER TYPE "AdminRole" ADD VALUE 'LEADER';
