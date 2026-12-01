CREATE TABLE IF NOT EXISTS wewin_working_schedule (
  week_start date PRIMARY KEY,
  synced_at timestamptz NOT NULL,
  people jsonb NOT NULL
);

-- Run as the same private backend role that reads and writes the table.
ALTER TABLE wewin_working_schedule ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON wewin_working_schedule FROM PUBLIC;
