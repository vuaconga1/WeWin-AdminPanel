import "server-only";
import { lstat, readFile, realpath } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { canSee } from "@/lib/page-access";
import type { SessionUser } from "@/lib/session";

type Viewer = Pick<SessionUser, "id" | "pages">;
const manifest = z.strictObject({
  instructions: z.string().trim().max(12_000).default(""),
  documents: z.array(z.string().trim().min(1).max(160)
    .regex(/^[^\\/:*?"<>|\x00-\x1f]+\.(md|txt|pdf)$/i)).max(12).default([]),
}).refine(m => (m.instructions || m.documents.length > 0) &&
  new Set(m.documents.map(name => name.toLowerCase())).size === m.documents.length);

export function usesLegalContext(user: Viewer) {
  const ids = process.env.CONTRACTS_LEGAL_CONTEXT_USER_IDS?.split(",").map(id => id.trim()).filter(Boolean);
  return canSee(user, "contracts.legal") && !!ids?.includes(user.id);
}

async function readSource(root: string, name: string, limit: number) {
  const file = path.join(root, name);
  const stat = await lstat(file);
  if (!stat.isFile() || stat.size === 0 || stat.size > limit || path.dirname(await realpath(file)) !== root) {
    throw new Error("Invalid legal context source");
  }
  const data = await readFile(file);
  if (data.length !== stat.size) throw new Error("Legal context changed while reading");
  return data;
}

// Only a curated server manifest can name sources. No user uploads or conversation exports are indexed.
export async function loadLegalContext(user: Viewer) {
  if (!usesLegalContext(user)) return null;
  const folder = process.env.CONTRACTS_LEGAL_CONTEXT_DIR?.trim();
  if (!folder || !path.isAbsolute(folder)) throw new Error("Missing private legal context directory");
  const root = await realpath(folder);
  const relative = path.relative(await realpath(process.cwd()), root);
  if (!path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(".." + path.sep)) {
    throw new Error("Legal context must be outside the app directory");
  }
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const file = await readSource(root, "context.json", 64 * 1024);
  const { instructions, documents } = manifest.parse(JSON.parse(decoder.decode(file)));
  const blocks = [];
  let remainingBytes = 8 * 1024 * 1024;
  let remainingChars = 80_000;
  for (const name of documents) {
    const pdf = name.toLowerCase().endsWith(".pdf");
    const bytes = await readSource(root, name, Math.min(remainingBytes, pdf ? 4 * 1024 * 1024 : remainingChars * 4));
    remainingBytes -= bytes.length;
    if (pdf) {
      if (!bytes.subarray(0, 5).equals(Buffer.from("%PDF-"))) throw new Error("Invalid reference PDF");
      blocks.push({
        type: "document", title: name,
        source: { type: "base64", media_type: "application/pdf", data: bytes.toString("base64") },
      });
    } else {
      const text = decoder.decode(bytes).trim();
      remainingChars -= text.length;
      if (!text || text.includes("\0") || remainingChars < 0) throw new Error("Invalid reference text");
      blocks.push({ type: "text", text: JSON.stringify({ source: name, text }) });
    }
  }
  return { instructions, documents, blocks };
}

export type LegalContext = Awaited<ReturnType<typeof loadLegalContext>>;
