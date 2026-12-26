import { after, NextResponse } from "next/server";
import { firstZodMessage, saveTaskSchema } from "@/lib/wework/schemas";
import { invalidJson, NO_STORE, weworkAuth, weworkFail } from "@/lib/wework/http";
import { flushWeworkMail } from "@/lib/wework/mail";
import { createTasks } from "@/lib/wework/service";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const auth = await weworkAuth("wework");
  if (auth.error) return auth.error;
  const raw = await request.json().catch(() => null);
  if (!raw) return invalidJson();
  const parsed = saveTaskSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ code: "INVALID_INPUT", message: firstZodMessage(parsed.error) }, { status: 400, headers: NO_STORE });
  }
  try {
    const body = await createTasks(auth.user!, parsed.data);
    after(flushWeworkMail);
    return NextResponse.json(body, { headers: NO_STORE });
  } catch (err) {
    return weworkFail(err, "Không giao được việc.");
  }
}
