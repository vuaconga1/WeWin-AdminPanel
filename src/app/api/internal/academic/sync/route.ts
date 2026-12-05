import { branchSchema, packetSchema, verifySignature } from "@/server/academic/contract";
import { saveAcademicPacket } from "@/server/academic/store";

export const runtime = "nodejs";
const MAX_BYTES = 3_500_000;
const reply = (status: number, body: object) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(request: Request) {
  const branch = branchSchema.safeParse(request.headers.get("x-academic-branch"));
  const stamp = request.headers.get("x-academic-time") ?? "";
  const signature = request.headers.get("x-academic-signature") ?? "";
  if (!branch.success || !/^\d{10}$/.test(stamp) || !/^[0-9a-f]{64}$/i.test(signature)) {
    return reply(401, { error: "UNAUTHORIZED" });
  }
  const secret = process.env[`ACADEMIC_SYNC_SECRET_${branch.data}`];
  if (!secret || secret.length < 32) return reply(401, { error: "UNAUTHORIZED" });
  const reader = request.body?.getReader();
  if (!reader) return reply(400, { error: "INVALID_PACKET" });
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > MAX_BYTES) {
        await reader.cancel();
        return reply(413, { error: "PACKET_TOO_LARGE" });
      }
      chunks.push(value);
    }
  } catch {
    return reply(400, { error: "INVALID_PACKET" });
  }
  const raw = Buffer.concat(chunks);
  if (!verifySignature(branch.data, stamp, signature, raw, secret)) return reply(401, { error: "UNAUTHORIZED" });
  let data: unknown;
  try { data = JSON.parse(raw.toString("utf8")); } catch { return reply(400, { error: "INVALID_PACKET" }); }
  const packet = packetSchema.safeParse(data);
  if (!packet.success || Date.parse(packet.data.observedAt) > Number(stamp) * 1000 + 1000 ||
      Date.parse(packet.data.observedAt) < Date.now() - 10 * 60_000) return reply(400, { error: "INVALID_PACKET" });
  try {
    await saveAcademicPacket(branch.data, packet.data);
    return reply(200, { ok: true, branch: branch.data });
  } catch {
    return reply(503, { error: "STORE_UNAVAILABLE" });
  }
}
