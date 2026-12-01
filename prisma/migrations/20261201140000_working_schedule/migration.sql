-- Weekly working schedules pushed by Apps Script (WEWIN MANAGEMENT).
CREATE TABLE IF NOT EXISTS "wewin_working_schedule" (
  "week_start" DATE NOT NULL,
  "synced_at" TIMESTAMPTZ NOT NULL,
  "people" JSONB NOT NULL,
  CONSTRAINT "wewin_working_schedule_pkey" PRIMARY KEY ("week_start")
);

ALTER TABLE "wewin_working_schedule" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "wewin_working_schedule" FROM PUBLIC;
