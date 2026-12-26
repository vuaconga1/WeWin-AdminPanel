import "server-only";
import {
  normalizeCompanyTaxCode,
  parseCompanyPayload,
  type TaxLookupResult,
} from "@/lib/invoice/invoice";
import { prisma } from "@/lib/db";

/**
 * Company suggestions by tax code from doanhnghiep.vn.
 * The API key stays server-side; results are cached so repeat lookups cost no quota.
 * When the key is not configured (or the provider fails) the form falls back to manual entry.
 */

const PROVIDER_BASE = "https://doanhnghiep.vn/api/v1/companies";
const FETCH_TIMEOUT_MS = 8_000;
const CACHE_TTL_MS = 90 * 24 * 60 * 60 * 1000;

function apiKey(): string {
  return process.env.DOANHNGHIEP_API_KEY?.trim() ?? "";
}

type NotFound = Extract<TaxLookupResult, { found: false }>;

function unavailable(taxCode: string, reason: NotFound["reason"]): NotFound {
  return { found: false, taxCode, reason };
}

/** Looks up a company tax code (10 digits, or 10-3 branch) for the invoice form. */
export async function lookupCompanyByTaxCode(raw: unknown): Promise<TaxLookupResult> {
  const taxCode = normalizeCompanyTaxCode(raw);
  if (!taxCode) return unavailable(raw === undefined || raw === null ? "" : String(raw), "invalid");

  const cached = await prisma.taxLookupCache.findUnique({
    where: { taxCode },
    select: { name: true, address: true, status: true, fetchedAt: true },
  });
  if (cached && Date.now() - cached.fetchedAt.getTime() < CACHE_TTL_MS) {
    return {
      found: true,
      taxCode,
      company: cached.name,
      address: cached.address,
      status: cached.status,
      source: "cache",
    };
  }

  const key = apiKey();
  if (!key) return unavailable(taxCode, "not_configured");

  let res: Response;
  try {
    res = await fetch(`${PROVIDER_BASE}/${taxCode}`, {
      headers: {
        "x-api-key": key,
        Accept: "application/json",
        "User-Agent": "WeWIN-AdminPanel/1.0",
      },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
  } catch (error) {
    console.error("[invoice] tax lookup fetch", error instanceof Error ? error.message : "failed");
    return unavailable(taxCode, "unavailable");
  }
  if (res.status === 404) return unavailable(taxCode, "not_found");
  if (!res.ok) {
    console.error("[invoice] tax lookup provider", res.status);
    return unavailable(taxCode, "unavailable");
  }

  const parsed = parseCompanyPayload(await res.json().catch(() => null));
  if (!parsed) return unavailable(taxCode, "not_found");

  const now = new Date();
  await prisma.taxLookupCache
    .upsert({
      where: { taxCode },
      update: { name: parsed.company, address: parsed.address, status: parsed.status, fetchedAt: now },
      create: {
        taxCode,
        name: parsed.company,
        address: parsed.address,
        status: parsed.status,
        fetchedAt: now,
      },
    })
    .catch((error: unknown) =>
      console.error("[invoice] tax lookup cache", error instanceof Error ? error.message : "failed"),
    );

  return {
    found: true,
    taxCode,
    company: parsed.company,
    address: parsed.address,
    status: parsed.status,
    source: "provider",
  };
}
