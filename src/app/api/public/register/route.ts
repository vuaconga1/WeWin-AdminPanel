import { validateRegistration } from "@/lib/invoice/registration";
import {
  jsonPublic,
  readPublicJson,
  rejectCrossOrigin,
} from "@/lib/invoice/public-http";
import { sendRegistrationToOffice } from "@/lib/invoice/registration-mail";
import { publicRegisterBodySchema } from "@/lib/invoice/schemas";
import { consumeRateLimit, requestClientIp } from "@/lib/simple-rate-limit";

export const runtime = "nodejs";

const RATE_MESSAGE = "Bạn thao tác quá nhanh. Thử lại sau một phút.";
const SEND_FAIL = "Chưa gửi được đăng ký. Vui lòng thử lại sau ít phút hoặc liên hệ WeWIN.";

/** Public e-invoice request: validates, then emails the details to backoffice. */
export async function POST(request: Request) {
  const originError = rejectCrossOrigin(request);
  if (originError) return originError;

  const limit = await consumeRateLimit({
    scope: "public-register",
    identity: requestClientIp(request),
    limit: 5,
    windowSeconds: 60,
  });
  if (!limit.allowed) return jsonPublic({ error: RATE_MESSAGE }, 429);

  const raw = await readPublicJson(request);
  if (raw instanceof Response) return raw;

  const parsed = publicRegisterBodySchema.safeParse(raw);
  if (!parsed.success) {
    return jsonPublic({ error: "Vui lòng kiểm tra lại các trường được đánh dấu." }, 400);
  }
  const body = parsed.data;

  // Honeypot: bots fill hidden fields. Pretend success so they do not retry.
  if (typeof body.website === "string" && body.website.trim()) return jsonPublic({ ok: true });

  const result = validateRegistration(body);
  if (!result.ok) {
    return jsonPublic(
      { error: "Vui lòng kiểm tra lại các trường được đánh dấu.", fields: result.errors },
      400,
    );
  }

  const sent = await sendRegistrationToOffice(result.value);
  if (!sent) {
    console.error("[invoice] registration email failed");
    return jsonPublic({ error: SEND_FAIL }, 503);
  }
  return jsonPublic({ ok: true });
}
