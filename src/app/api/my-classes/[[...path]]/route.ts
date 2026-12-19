import { actor, respond, requireThat } from "@/server/class-web/access";
import { listClasses, detail, history, status, change, calendar } from "@/server/class-web/classes";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ path?: string[] }> };
async function handle(req: Request, ctx: Context) {
  return respond(async () => {
    const user = await actor(req);
    const parts = (await ctx.params).path || [],
      [id, action] = parts,
      p = new URL(req.url).searchParams;
    requireThat(parts.length <= 2, "Không tìm thấy.", 404);
    if (req.method === "GET") {
      if (!id) return listClasses(user);
      if (!action) return detail(user, id);
      if (action === "history" && p.get("section")==="calendar") return calendar(user,id,p);
      if (action === "history") return history(user, id, p);
      if (action === "status") return status(user, id, p);
    }
    requireThat(
      id &&
        action &&
        (req.method === "PATCH"
          ? action === "draft"
          : req.method === "POST" && ["preview", "publish", "unlock", "discard"].includes(action)),
      "Thao tác không hợp lệ.",
      405,
    );
    return change(user, id, action, await req.json());
  });
}
export { handle as GET, handle as POST, handle as PATCH };
