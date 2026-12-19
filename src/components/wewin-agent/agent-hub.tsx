"use client";

import { ExternalLink, MessageCircle, Send, Sparkles } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { parseAgentHubTab, type AgentHubTab } from "@/lib/wewin-agent-access";

export type AgentHubConfig = {
  telegram: { url: string | null } | null;
  teams: { id: string; label: string; url: string | null }[];
  claude: { url: string | null } | null;
  gemini: { url: string | null } | null;
};

const TAB_LABELS: Record<AgentHubTab, string> = {
  telegram: "Telegram",
  gpt: "ChatGPT",
  claude: "Claude",
  gemini: "Gemini",
};

function LaunchLink({ url, label }: { url: string | null; label: string }) {
  return url ? (
    <a href={url} target="_blank" rel="noopener noreferrer" className="mt-5 inline-flex min-h-10 items-center gap-2 rounded-lg bg-wewin-navy px-4 py-2 text-sm font-semibold text-white hover:bg-wewin-navy-hover">
      {label}<ExternalLink className="h-4 w-4" aria-hidden />
    </a>
  ) : (
    <p className="mt-5 rounded-lg border border-wewin-border bg-wewin-bg px-4 py-3 text-sm text-zinc-500">Đang chờ cấu hình liên kết.</p>
  );
}

function PublicAiPanel({
  name,
  host,
  url,
  loginHint,
}: {
  name: string;
  host: string;
  url: string | null;
  loginHint: string;
}) {
  return (
    <section className="rounded-xl border border-wewin-border bg-white p-5 shadow-sm sm:p-6">
      <h2 className="flex items-center gap-2 text-lg font-bold text-wewin-navy">
        <Sparkles className="h-5 w-5 text-wewin-accent-blue" aria-hidden />
        {name}
      </h2>
      <p className="mt-2 text-sm text-zinc-600">
        Mở đúng trang web {host}. Bạn đăng nhập tài khoản {name} của mình và dùng như khi vào {host} trực tiếp: chat, lịch sử, file và các tính năng trên tài khoản đó.
      </p>
      <p className="mt-3 text-sm text-zinc-500">{loginHint}</p>
      <LaunchLink url={url} label={`Mở ${name}`} />
    </section>
  );
}

export function WeWinAgentHub({
  config,
  initialTab,
}: {
  config: AgentHubConfig;
  initialTab?: string | null;
}) {
  const searchParams = useSearchParams();
  const allowed = {
    telegram: !!config.telegram,
    gpt: config.teams.length > 0,
    claude: !!config.claude,
    gemini: !!config.gemini,
  };
  const tab = parseAgentHubTab(searchParams.get("tab") ?? initialTab, allowed);
  const tabs = (Object.keys(TAB_LABELS) as AgentHubTab[]).filter(id => allowed[id]);

  if (!tab) {
    return (
      <p className="rounded-xl border border-wewin-border bg-white p-5 text-sm text-zinc-600 shadow-sm">
        Tài khoản này chưa được cấp công cụ WeWIN Agent nào.
      </p>
    );
  }

  return (
    <div className="space-y-5">
      <nav className="flex flex-wrap gap-2" aria-label="WeWIN Agent">
        {tabs.map(id => {
          const active = tab === id;
          return (
            <Link
              key={id}
              href={`/wewin-agent?tab=${id}`}
              aria-current={active ? "page" : undefined}
              className={`inline-flex min-h-10 items-center rounded-full px-4 py-2 text-sm font-semibold ${
                active
                  ? "bg-wewin-navy text-white"
                  : "border border-wewin-border bg-white text-wewin-navy hover:bg-wewin-bg"
              }`}
            >
              {TAB_LABELS[id]}
            </Link>
          );
        })}
      </nav>

      {tab === "telegram" && config.telegram ? (
        <section className="rounded-xl border border-wewin-border bg-white p-5 shadow-sm sm:p-6">
          <h2 className="flex items-center gap-2 text-lg font-bold text-wewin-navy"><Send className="h-5 w-5 text-wewin-accent-blue" aria-hidden />Telegram · WeWIN Agent</h2>
          <p className="mt-2 text-sm text-zinc-600">Trò chuyện với trợ lý của team Học vụ.</p>
          <LaunchLink url={config.telegram.url} label="Mở Telegram" />
        </section>
      ) : null}

      {tab === "gpt" && config.teams.length > 0 ? (
        <section className="space-y-3" aria-labelledby="chatgpt-heading">
          <div>
            <h2 id="chatgpt-heading" className="flex items-center gap-2 text-lg font-bold text-wewin-navy"><MessageCircle className="h-5 w-5" aria-hidden />ChatGPT theo team</h2>
            <p className="mt-1 text-sm text-zinc-600">Mở GPT của team bằng tài khoản ChatGPT của bạn để trò chuyện riêng.</p>
          </div>
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {config.teams.map(team => (
              <article key={team.id} className="rounded-xl border border-wewin-border bg-white p-5 shadow-sm">
                <p className="text-xs font-semibold text-wewin-accent-blue">ChatGPT</p>
                <h3 className="mt-2 text-base font-bold text-wewin-navy">WeWIN · {team.label}</h3>
                <LaunchLink url={team.url} label="Mở GPT của team" />
              </article>
            ))}
          </div>
        </section>
      ) : null}

      {tab === "claude" && config.claude ? (
        <PublicAiPanel
          name="Claude"
          host="claude.ai"
          url={config.claude.url}
          loginHint="Claude không cho nhúng trang vào website khác. Tab này mở claude.ai để bạn đăng nhập thật, không dùng chung tài khoản panel."
        />
      ) : null}

      {tab === "gemini" && config.gemini ? (
        <PublicAiPanel
          name="Gemini"
          host="gemini.google.com"
          url={config.gemini.url}
          loginHint="Gemini không cho nhúng trang vào website khác. Tab này mở gemini.google.com để bạn đăng nhập Google như khi dùng Gemini trên web."
        />
      ) : null}
    </div>
  );
}
