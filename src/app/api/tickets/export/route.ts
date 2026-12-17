import { canSee } from "@/lib/page-access";
import {
  authPanel,
  handleError,
  invalidInput,
} from "@/lib/tickets/http";
import { PRIORITY_LABEL, STATUS_LABEL } from "@/lib/tickets/constants";
import type {
  TicketPriorityValue,
  TicketStatusValue,
} from "@/lib/tickets/constants";
import { ticketListQuerySchema } from "@/lib/tickets/schemas";
import { exportRows } from "@/lib/tickets/service";

export const runtime = "nodejs";

/** Neutralise spreadsheet formulas (CSV injection) and escape quotes. */
function csvCell(value: unknown): string {
  const s = String(value ?? "").replace(/^[=+\-@\t\r]/, "'$&");
  return `"${s.replaceAll('"', '""')}"`;
}

function vnDate(d: Date): string {
  return new Date(d.getTime() + 7 * 3600 * 1000).toISOString().slice(0, 10);
}

export async function GET(request: Request) {
  const { user, error } = await authPanel("export");
  if (error) return error;

  const params = Object.fromEntries(new URL(request.url).searchParams);
  const parsed = ticketListQuerySchema.safeParse(params);
  if (!parsed.success) return invalidInput(parsed.error);

  try {
    const { bugs, features } = await exportRows(parsed.data, {
      bugs: canSee(user, "tickets.bugs"),
      features: canSee(user, "tickets.features"),
    });
    const rows: unknown[][] = [
      [
        "Loại",
        "Mã",
        "Ngày báo / đăng",
        "Tiêu đề",
        "Hệ thống",
        "Team",
        "Người báo / đăng",
        "IT phụ trách",
        "Trạng thái",
        "Hiện trạng / nội dung",
        "Hướng xử lý / hướng dẫn",
        "Ưu tiên",
      ],
      ...bugs.map((b) => [
        "Bug",
        b.code,
        vnDate(b.createdAt),
        b.title,
        b.system,
        b.team,
        b.reporterName,
        b.owner ?? "",
        STATUS_LABEL[b.status as TicketStatusValue],
        b.description,
        b.resolution,
        PRIORITY_LABEL[b.priority as TicketPriorityValue],
      ]),
      ...features.map((f) => [
        "Feature",
        f.id,
        vnDate(f.createdAt),
        f.title,
        f.system,
        "Toàn team",
        f.authorName,
        f.authorName,
        "Đã công bố",
        f.description,
        f.guide,
        "",
      ]),
    ];
    const csv = "\ufeff" + rows.map((r) => r.map(csvCell).join(",")).join("\r\n");
    const name = `WeWIN_IT_Tickets_${parsed.data.month ?? "all"}.csv`;
    return new Response(csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${name}"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (err) {
    return handleError("export", err);
  }
}
