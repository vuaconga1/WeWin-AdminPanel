/**
 * Ensure all panel accounts have an active HR entry, preserving HR-maintained fields.
 * Run: node --conditions=react-server --import tsx scripts/backfill-staff-hr.ts
 */
import { createRequire } from "node:module";
import { prisma } from "../src/lib/db";
import { backfillStaffIntoHrDirectory } from "../src/lib/workspace/ensure-hr-staff";

const require = createRequire(import.meta.url);
require("@next/env").loadEnvConfig(process.cwd());

backfillStaffIntoHrDirectory()
  .then(touched => console.log(`HR entries created/reactivated: ${touched}`))
  .catch(error => { console.error(error); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
