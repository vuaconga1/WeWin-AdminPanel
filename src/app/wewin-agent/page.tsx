import { Suspense } from "react";
import { AdminShell } from "@/components/admin-shell";
import { WeWinAgentHub } from "@/components/wewin-agent/agent-hub";
import { canSee } from "@/lib/page-access";
import { listProducts } from "@/lib/products";
import { requirePanelPage } from "@/lib/require-admin-page";
import { getWeWinAgentConfig } from "@/lib/wewin-agent-config";

export const dynamic = "force-dynamic";

type PageProps = {
  searchParams: Promise<{ tab?: string }>;
};

export default async function WeWinAgentPage({ searchParams }: PageProps) {
  const user = await requirePanelPage("/wewin-agent");
  const config = getWeWinAgentConfig(user);
  const teams = config.teams.filter(team => canSee(user, "agent." + team.id));
  const sp = await searchParams;

  return (
    <AdminShell user={user} products={listProducts()} active="wewin-agent">
      <div className="space-y-5">
        <section className="rounded-2xl bg-wewin-navy p-6 text-white sm:p-8">
          <p className="text-xs font-bold uppercase tracking-widest text-wewin-gold">WeWIN Education</p>
          <h1 className="mt-2 text-2xl font-bold">WeWIN Agent</h1>
          <p className="mt-3 text-sm text-white/80">Trợ lý dành cho team của bạn. Claude và Gemini mở trang web chính thức để đăng nhập tài khoản riêng.</p>
        </section>
        <Suspense fallback={<p className="text-sm text-zinc-500">Đang tải WeWIN Agent…</p>}>
          <WeWinAgentHub
            initialTab={sp.tab}
            config={{
              telegram: config.telegram && canSee(user, "agent.telegram") ? config.telegram : null,
              teams,
              claude: config.claude && canSee(user, "agent.claude") ? config.claude : null,
              gemini: config.gemini && canSee(user, "agent.gemini") ? config.gemini : null,
            }}
          />
        </Suspense>
      </div>
    </AdminShell>
  );
}
