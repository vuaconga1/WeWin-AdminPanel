import { NextResponse } from "next/server";
import { NO_STORE, requireZaloApi } from "@/lib/zalo/http";
import { getOaAccountInfo, listOaZbsTemplates } from "@/lib/zalo/oa-profile";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await requireZaloApi();
  if (!auth.ok) return auth.response;
  const url = new URL(request.url);
  const templateId = url.searchParams.get("templateId")?.trim();
  if (templateId) {
    const { getOaZbsTemplateInfo } = await import("@/lib/zalo/oa-profile");
    const template = await getOaZbsTemplateInfo(templateId);
    return NextResponse.json({ ok: true, template }, { headers: NO_STORE });
  }
  const [oa, templates] = await Promise.all([
    getOaAccountInfo(),
    listOaZbsTemplates(),
  ]);
  return NextResponse.json(
    { ok: true, oa, templates: templates.templates, templatesAvailable: templates.available },
    { headers: NO_STORE },
  );
}
