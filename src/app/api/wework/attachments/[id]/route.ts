import { NextResponse } from "next/server";
import { NO_STORE, weworkAuth, weworkFail } from "@/lib/wework/http";
import { readAttachment } from "@/lib/wework/extras";

export const runtime = "nodejs";

export async function GET(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await weworkAuth("wework");
  if (auth.error) return auth.error;
  const { id } = await ctx.params;
  try {
    const file = await readAttachment(auth.user!, id);
    return new NextResponse(new Uint8Array(file.data), {
      headers: {
        ...NO_STORE,
        "Content-Type": file.mimeType,
        "Content-Disposition": `attachment; filename="${file.fileName.replaceAll('"', "")}"`,
      },
    });
  } catch (err) {
    return weworkFail(err, "Không tải được file.");
  }
}
