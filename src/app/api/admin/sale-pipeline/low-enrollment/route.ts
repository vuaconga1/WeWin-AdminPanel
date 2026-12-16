import { requireSalePipelineApi } from "@/lib/api-auth";
import { prisma } from "@/lib/db";
import { branches } from "@/server/academic/contract";
import { enrollmentSummary } from "@/server/low-enrollment";

export const dynamic = "force-dynamic";
export async function GET() {
  const auth = await requireSalePipelineApi();
  const headers = { "Cache-Control": "private, no-store", Vary: "Cookie" };
  if (!auth.ok) return Response.json({ error: auth.code }, { status: auth.status, headers });
  const data = await Promise.all(branches.map(async branch => {
    try {
      const row = await prisma.weWinAcademicSnapshot.findUnique({
        where: { branch_profileId_section_period: { branch, profileId: "", section: "directory", period: "" } },
        select: { dataAt: true, payload: true },
      });
      return enrollmentSummary(branch, row?.dataAt ?? null, row?.payload);
    } catch {
      return { branch, updatedAt: null, rows: [], error: true };
    }
  }));
  return Response.json({ branches: data }, { headers });
}
