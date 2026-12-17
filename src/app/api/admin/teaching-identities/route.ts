import { requireAdminApi } from "@/lib/api-auth";
import { z } from "zod";
import { isDeepStrictEqual } from "node:util";
import { prisma } from "@/lib/db";
import { nameKey, grantsFor, staffSchema } from "@/lib/class-web";
import {
  actor,
  audit,
  asJson,
  currentUser,
  quarantine,
  requireThat,
  respond,
  people,
  lock,
} from "@/server/class-web/access";
export const dynamic = "force-dynamic";
async function handle(req: Request) {
  return respond(async () => {
    const auth = await requireAdminApi("accounts", req.method === "POST" ? "update" : undefined);
    requireThat(auth.ok, "Không có quyền quản lý tài khoản.", 403);
    const user = await actor(req);
    requireThat(user.role === "ADMIN", "Chỉ Admin được xác minh tài khoản.", 403);
    const choice =
      req.method === "POST"
        ? z
            .object({
              name: z.string().trim().min(1).max(160),
              scope: z.string().regex(/^(?:\*|(?:NTL|XVNT)-WW\d+)$/),
              userId: z.string().max(160),
            })
            .strict()
            .parse(await req.json())
        : null;
    return prisma.$transaction(
      async (tx) => {
        if (choice) {
          await lock(tx, "NTL");
          await lock(tx, "XVNT");
        }
        await currentUser(tx, user);
        const all = await people(tx);
        const classes = await tx.classAssignment.findMany({
          where: { active: true, observedAt: { gte: new Date(Date.now() - 900000) } },
          select: { id: true, staff: true, grants: true },
        });
        if (choice) {
          const name = nameKey(choice.name),
            scope = choice.scope;
          const affected = classes.filter(
            (c) =>
              (scope === "*" || c.id === scope) &&
              staffSchema.parse(c.staff).some((s) => nameKey(s.name) === name),
          );
          requireThat(affected.length, "Phân công đã thay đổi.");
          if (choice.userId) {
            requireThat(
              all.some((p) => p.id === choice.userId && nameKey(p.fullName || "") === name),
              "Tên tài khoản không khớp.",
            );
            const data = { ...choice, name, assignedBy: user.id };
            await tx.teachingIdentity.upsert({
              where: { name_scope: { name, scope } },
              create: data,
              update: data,
            });
          } else await tx.teachingIdentity.deleteMany({ where: { name, scope } });
          const links = await tx.teachingIdentity.findMany();
          const changed = [];
          for (const c of affected) {
            const grants = grantsFor(staffSchema.parse(c.staff), c.id, all, links);
            if (!isDeepStrictEqual(c.grants, { ...grants })) changed.push(c.id);
            await tx.classAssignment.update({ where: { id: c.id }, data: { grants: asJson(grants) } });
            await audit(tx, c.id, user.id, "IDENTITY", choice);
          }
          await quarantine(tx, changed);
        }
        const links = await tx.teachingIdentity.findMany();
        const names = [
          ...new Set(classes.flatMap((c) => staffSchema.parse(c.staff).map((s) => nameKey(s.name)))),
        ];
        return names.flatMap((name) => {
          const users = all.filter((u) => nameKey(u.fullName || "") === name);
          if (users.length === 1 && !links.some((l) => l.name === name)) return [];
          return [
            {
              name,
              users,
              links: links.filter((l) => l.name === name),
              classes: classes
                .filter((c) => staffSchema.parse(c.staff).some((s) => nameKey(s.name) === name))
                .map((c) => c.id),
            },
          ];
        });
      },
      { timeout: 20000 },
    );
  });
}
export { handle as GET, handle as POST };
