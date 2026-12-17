import { canSee } from "@/lib/page-access";
import { ExternalLink, MessageCircle, Send } from "lucide-react";
import { redirect } from "next/navigation";
import { AdminShell } from "@/components/admin-shell";
import { listProducts } from "@/lib/products";
import { requirePanelPage } from "@/lib/require-admin-page";
import { defaultHomePath } from "@/lib/roles";
import { canAccessWeWinAgent } from "@/lib/wewin-agent-access";
import { getWeWinAgentConfig } from "@/lib/wewin-agent-config";

export const dynamic = "force-dynamic";

function LaunchLink({ url, label }: { url: string | null; label: string }) {
  return url ? (
    <a href={url} target="_blank" rel="noopener noreferrer" className="mt-5 inline-flex min-h-10 items-center gap-2 rounded-lg bg-wewin-navy px-4 py-2 text-sm font-semibold text-white hover:bg-wewin-navy-hover">
      {label}<ExternalLink className="h-4 w-4" aria-hidden />
    </a>
  ) : (
    <p className="mt-5 rounded-lg border border-wewin-border bg-wewin-bg px-4 py-3 text-sm text-zinc-500">Đang chờ cấu hình liên kết.</p>
  );
}

export default async function WeWinAgentPage() {
  const user = await requirePanelPage("/wewin-agent");
  if (!canAccessWeWinAgent(user.role)) redirect(defaultHomePath(user.role));
  const config = getWeWinAgentConfig(user.role);
  const teams = config.teams.filter(team => canSee(user, "agent." + team.id));

  return (
    <AdminShell user={user} products={listProducts()} active="wewin-agent">
      <div className="space-y-5">
        <section className="rounded-2xl bg-wewin-navy p-6 text-white sm:p-8">
          <p className="text-xs font-bold uppercase tracking-widest text-wewin-gold">WeWIN Education</p>
          <h1 className="mt-2 text-2xl font-bold">WeWIN Agent</h1>
          <p className="mt-3 text-sm text-white/80">Trợ lý dành cho team của bạn.</p>
        </section>
        {config.telegram && canSee(user, "agent.telegram") ? (
          <section className="rounded-xl border border-wewin-border bg-white p-5 shadow-sm sm:p-6">
            <h2 className="flex items-center gap-2 text-lg font-bold text-wewin-navy"><Send className="h-5 w-5 text-wewin-accent-blue" aria-hidden />Telegram · WeWIN Agent</h2>
            <p className="mt-2 text-sm text-zinc-600">Trò chuyện với trợ lý của team Học vụ.</p>
            <LaunchLink url={config.telegram.url} label="Mở Telegram" />
          </section>
        ) : null}
        {teams.length > 0 && <section className="space-y-3" aria-labelledby="chatgpt-heading">
          <div>
            <h2 id="chatgpt-heading" className="flex items-center gap-2 text-lg font-bold text-wewin-navy"><MessageCircle className="h-5 w-5" aria-hidden />ChatGPT theo team</h2>
            <p className="mt-1 text-sm text-zinc-600">Mở GPT của team bằng tài khoản ChatGPT của bạn để trò chuyện riêng.</p>
          </div>
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {teams.map(team => (
              <article key={team.id} className="rounded-xl border border-wewin-border bg-white p-5 shadow-sm">
                <p className="text-xs font-semibold text-wewin-accent-blue">ChatGPT</p>
                <h3 className="mt-2 text-base font-bold text-wewin-navy">WeWIN · {team.label}</h3>
                <LaunchLink url={team.url} label="Mở GPT của team" />
              </article>
            ))}
          </div>
        </section>}
      </div>
    </AdminShell>
  );
}
