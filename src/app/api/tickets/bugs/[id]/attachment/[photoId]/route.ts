import { authPanel, errorJson, handleError, isValidId } from "@/lib/tickets/http";
import { getBugAttachment } from "@/lib/tickets/service";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string; photoId: string }> };

export async function GET(_request: Request, ctx: Ctx) {
  const { error } = await authPanel("bugs");
  if (error) return error;
  const { id, photoId } = await ctx.params;
  if (!isValidId(id) || !isValidId(photoId)) return errorJson("NOT_FOUND", 404);

  try {
    const file = await getBugAttachment(id, photoId);
    return new Response(new Uint8Array(file.data), {
      headers: {
        "Content-Type": file.mimeType,
        "Content-Length": String(file.data.length),
        // Stored mime comes from magic-byte sniffing; still forbid sniffing/inline script.
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; img-src 'self' data:",
        // Attachments are immutable per ticket id.
        "Cache-Control": "private, max-age=3600",
      },
    });
  } catch (err) {
    return handleError("bugs:attachment", err);
  }
}
