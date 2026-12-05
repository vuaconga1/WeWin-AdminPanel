CREATE TABLE "wewin_academic_snapshot" (
    "branch" TEXT NOT NULL CHECK ("branch" IN ('NTL', 'XVNT')),
    "profile_id" TEXT NOT NULL,
    "section" TEXT NOT NULL,
    "period" TEXT NOT NULL,
    "observed_at" TIMESTAMPTZ(3) NOT NULL,
    "data_at" TIMESTAMPTZ(3),
    "status" TEXT NOT NULL CHECK ("status" IN ('ok', 'error')),
    "payload" JSONB,
    CONSTRAINT "wewin_academic_snapshot_pkey" PRIMARY KEY ("branch", "profile_id", "section", "period")
);
