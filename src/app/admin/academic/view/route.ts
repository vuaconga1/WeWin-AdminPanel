import { readFile } from "node:fs/promises";
import path from "node:path";
import { canViewAcademic } from "@/lib/academic-access";
import { getSessionUser } from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const user = await getSessionUser();
  if (!user) return Response.redirect(new URL("/login?next=%2Facademic", request.url), 302);
  if (!canViewAcademic(user.role)) return new Response(null, { status: 403 });
  const html = await readFile(path.join(process.cwd(), "src/server/academic/index.html"), "utf8");
  return new Response(html, { headers: {
    "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "private, max-age=300",
    "X-Frame-Options": "SAMEORIGIN",
    Vary: "Cookie",
  } });
}
