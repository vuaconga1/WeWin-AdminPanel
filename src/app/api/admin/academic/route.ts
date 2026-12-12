import { canViewAcademic } from "@/lib/academic-access";
import { jsonResponse } from "@/lib/server-timing";
import { getSessionUser } from "@/lib/session";
import { branchSchema, periodSchema, profileSchema, sectionSchema } from "@/server/academic/contract";
import { readAcademicClass, readAcademicOverview } from "@/server/academic/store";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  const started = performance.now();
  const reply = (status: number, body: object) =>
    jsonResponse(body, started, {
      status,
      headers: { "Cache-Control": "private, no-store", Vary: "Cookie" },
    });

  const user = await getSessionUser();
  if (!user) return reply(401, { error: "LOGIN_REQUIRED" });
  if (!canViewAcademic(user.role)) return reply(403, { error: "FORBIDDEN_ROLE" });
  const query = new URL(request.url).searchParams;
  const branch = branchSchema.safeParse(query.get("branch"));
  const profile = query.get("profile");
  const section = query.get("section") ?? "roster";
  const period = periodSchema.safeParse(query.get("period") ?? "live");
  if ((query.has("branch") && !branch.success) || !period.success ||
      (profile && (!branch.success || !profileSchema.safeParse(profile).success ||
        (section !== "roster" && !sectionSchema.safeParse(section).success)))) return reply(400, { error: "INVALID_QUERY" });
  try {
    if (!profile) return reply(200, await readAcademicOverview(branch.data));
    const result = await readAcademicClass(branch.data!, profile, section, period.data);
    return result ? reply(200, result) : reply(404, { error: "CLASS_NOT_AVAILABLE" });
  } catch {
    return reply(503, { error: "STORE_UNAVAILABLE" });
  }
}
