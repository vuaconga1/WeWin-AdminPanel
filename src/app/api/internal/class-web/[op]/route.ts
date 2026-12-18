import { authenticate, connector } from "@/server/class-web/connector";
import { requireThat, respond } from "@/server/class-web/access";
export async function POST(req: Request, ctx: { params: Promise<{ op: string }> }) {
  return respond(async () => {
    const { op } = await ctx.params;
    requireThat(["sync", "pilot", "claim", "result"].includes(op), "Not found", 404);
    const reader = req.body?.getReader();
    requireThat(reader, "Empty", 400);
    const chunks: Uint8Array[] = [];
    let size = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 3500000) {
        await reader.cancel();
        requireThat(false, "Too large", 413);
      }
      chunks.push(value);
    }
    const raw = Buffer.concat(chunks).toString("utf8");
    const { branch, nonce } = authenticate(req, op, raw);
    return connector(branch, nonce, op, JSON.parse(raw));
  });
}
