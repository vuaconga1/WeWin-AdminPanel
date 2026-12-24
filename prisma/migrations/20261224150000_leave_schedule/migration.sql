-- Staff leave responses pushed by Apps Script (Thông tin nhân sự · it@wewin.edu.vn).
CREATE TABLE IF NOT EXISTS "wewin_leave_schedule" (
  "id" TEXT NOT NULL,
  "synced_at" TIMESTAMPTZ NOT NULL,
  "sheet_name" TEXT NOT NULL,
  "headers" JSONB NOT NULL,
  "rows" JSONB NOT NULL,
  CONSTRAINT "wewin_leave_schedule_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "wewin_leave_schedule" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "wewin_leave_schedule" FROM PUBLIC;
