-- Company tax-code lookup cache for the public /xuat-hoa-don form.
CREATE TABLE "TaxLookupCache" (
    "taxCode" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "status" TEXT,
    "fetchedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TaxLookupCache_pkey" PRIMARY KEY ("taxCode")
);

CREATE INDEX "TaxLookupCache_fetchedAt_idx" ON "TaxLookupCache"("fetchedAt");
