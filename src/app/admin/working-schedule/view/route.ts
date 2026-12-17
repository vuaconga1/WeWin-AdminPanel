import { canSee } from "@/lib/page-access";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { getSessionUser, isPanelRole } from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const HTML_PATH = path.join(
  process.cwd(),
  "src",
  "server",
  "working-schedule.html",
);

export async function GET(request: Request) {
  const user = await getSessionUser();
  const url = new URL(request.url);
  const next = encodeURIComponent("/admin/working-schedule/view");

  if (!user) {
    return Response.redirect(new URL(`/login?next=${next}`, url.origin), 302);
  }
  if (!isPanelRole(user.role) || !canSee(user, "home.working-schedule")) {
    return new Response(null, { status: 403 });
  }

  const html = await readFile(HTML_PATH, "utf8");
  return new Response(html, {
    status: 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "private, no-store",
      Vary: "Cookie",
    },
  });
}
