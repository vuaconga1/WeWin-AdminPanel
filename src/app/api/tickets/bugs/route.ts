import { NextResponse } from "next/server";
import { MAX_PHOTOS, MAX_PHOTOS_BYTES } from "@/lib/tickets/constants";
import {
  authPanel,
  errorJson,
  handleError,
  invalidInput,
  NO_STORE,
} from "@/lib/tickets/http";
import { bugCreateSchema, ticketListQuerySchema } from "@/lib/tickets/schemas";
import { createBug, listBugs, readPhotos } from "@/lib/tickets/service";
import { consumeRateLimit } from "@/lib/simple-rate-limit";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const { error } = await authPanel();
  if (error) return error;

  const params = Object.fromEntries(new URL(request.url).searchParams);
  const parsed = ticketListQuerySchema.safeParse(params);
  if (!parsed.success) return invalidInput(parsed.error);

  try {
    return NextResponse.json(await listBugs(parsed.data), {
      headers: NO_STORE,
    });
  } catch (err) {
    return handleError("bugs:list", err);
  }
}

export async function POST(request: Request) {
  const { user, error } = await authPanel();
  if (error) return error;

  const limit = await consumeRateLimit({
    scope: "tickets:create",
    identity: user.id,
    limit: 20,
    windowSeconds: 600,
  });
  if (!limit.allowed) return errorJson("RATE_LIMITED", 429);

  // Reject oversize bodies early (all photos + small headroom for text).
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > MAX_PHOTOS_BYTES + 64 * 1024) {
    return errorJson("PHOTO_TOO_LARGE", 413);
  }

  const form = await request.formData().catch(() => null);
  if (!form) return errorJson("INVALID_INPUT", 400);

  const parsed = bugCreateSchema.safeParse({
    title: form.get("title") ?? undefined,
    system: form.get("system") ?? undefined,
    team: form.get("team") ?? undefined,
    branch: form.get("branch") ?? undefined,
    priority: form.get("priority") ?? undefined,
    description: form.get("description") ?? undefined,
  });
  if (!parsed.success) return invalidInput(parsed.error);

  // "photos" (repeated) is the multi-upload field; "photo" is legacy single.
  const files = form
    .getAll("photos")
    .filter((f): f is File => f instanceof File && f.size > 0);
  if (files.length === 0) {
    const legacy = form.get("photo");
    if (legacy instanceof File && legacy.size > 0) files.push(legacy);
  }
  if (files.length === 0) {
    return errorJson("INVALID_INPUT", 400, { photo: "PHOTO_REQUIRED" });
  }
  if (files.length > MAX_PHOTOS) {
    return errorJson("INVALID_INPUT", 400, { photo: "PHOTOS_TOO_MANY" });
  }

  try {
    const photos = await readPhotos(files);
    const ticket = await createBug(user, parsed.data, photos);
    return NextResponse.json(ticket, { status: 201, headers: NO_STORE });
  } catch (err) {
    return handleError("bugs:create", err);
  }
}
