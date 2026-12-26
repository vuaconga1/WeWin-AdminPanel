import { jsonPublic } from "@/lib/invoice/public-http";
import { publicTaxLookupQuerySchema } from "@/lib/invoice/schemas";
import { lookupCompanyByTaxCode } from "@/lib/invoice/tax-lookup";
import { consumeRateLimit, requestClientIp } from "@/lib/simple-rate-limit";

export const runtime = "nodejs";

const RATE_MESSAGE = "Bạn thao tác quá nhanh. Thử lại sau một phút.";

/**
 * Public company suggestion for the registration form: `?taxCode=0101248141`.
 * Always 200 with `{ found, ... }` — a miss just means "enter it by hand". Rate limited per IP.
 */
export async function GET(request: Request) {
  const limit = await consumeRateLimit({
    scope: "public-tax-lookup",
    identity: requestClientIp(request),
    limit: 20,
    windowSeconds: 60,
  });
  if (!limit.allowed) return jsonPublic({ error: RATE_MESSAGE }, 429);

  const params = Object.fromEntries(new URL(request.url).searchParams);
  const parsed = publicTaxLookupQuerySchema.safeParse(params);
  const taxCode = parsed.success ? parsed.data.taxCode : undefined;
  return jsonPublic(await lookupCompanyByTaxCode(taxCode));
}
