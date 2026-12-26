"use client";

import dynamic from "next/dynamic";
import { useEffect, useState, type ReactNode } from "react";
import {
  ArrowRight,
  Building2,
  CalendarClock,
  Check,
  CheckCircle2,
  FilePlus2,
  FileSignature,
  FileText,
  FolderOpen,
  Layers,
  PencilLine,
  Scale,
  Search,
  Users,
} from "lucide-react";
import { PanelTopbar } from "@/components/panel-topbar";
import { useAllowedTab } from "@/hooks/use-allowed-tab";

const LegalAssistant = dynamic(() => import("./legal-assistant"), {
  loading: () => (
    <div className="rounded-xl border border-wewin-border bg-white px-5 py-10 text-center text-sm text-zinc-500 shadow-sm">
      Đang tải trợ lý pháp lý…
    </div>
  ),
});

type Tab = "overview" | "contracts" | "partners" | "legal";
type Range = "7d" | "30d" | "month";

const TABS: { id: Tab; label: string }[] = [
  { id: "overview", label: "Tổng quan" },
  { id: "contracts", label: "Hợp đồng" },
  { id: "partners", label: "Đối tác" },
  { id: "legal", label: "Tư vấn luật và hợp đồng" },
];

const KPI = [
  {
    label: "Mẫu hợp đồng",
    Icon: FolderOpen,
    iconBg: "bg-wewin-accent-blue-bg text-wewin-navy",
  },
  {
    label: "Hợp đồng đang hiệu lực",
    Icon: CheckCircle2,
    iconBg: "bg-emerald-50 text-emerald-700",
  },
  {
    label: "Sắp hết hạn",
    Icon: CalendarClock,
    iconBg: "bg-amber-50 text-amber-800",
  },
  {
    label: "Đối tác",
    Icon: Users,
    iconBg: "bg-sky-50 text-sky-700",
  },
] as const;

const QUICK_ACTIONS = [
  {
    id: "create",
    label: "Tạo hợp đồng",
    Icon: FilePlus2,
  },
  {
    id: "pdf",
    label: "Xuất PDF",
    Icon: FileText,
  },
  {
    id: "partners",
    label: "Quản lý đối tác",
    Icon: Building2,
  },
  {
    id: "addendum",
    label: "Tạo phụ lục",
    Icon: Layers,
  },
] as const;

const RANGE_LABEL: Record<Range, string> = {
  "7d": "7 ngày qua",
  "30d": "30 ngày qua",
  month: "Tháng này",
};

const card = "rounded-xl border border-wewin-border bg-white shadow-sm";
const sectionHead =
  "flex items-center justify-between gap-3 border-b border-wewin-border/80 px-4 py-3 sm:px-5";

function EmptyBlock({ message }: { message: string }) {
  return (
    <p className="px-4 py-10 text-center text-sm text-zinc-500">{message}</p>
  );
}

function RangeSelect({
  range,
  onChange,
}: {
  range: Range;
  onChange: (next: Range) => void;
}) {
  return (
    <label className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-wewin-border bg-white px-3 py-1.5 text-sm shadow-sm focus-within:border-wewin-accent-blue">
      <span className="sr-only">Khoảng thời gian</span>
      <select
        value={range}
        onChange={(e) => onChange(e.target.value as Range)}
        className="bg-transparent text-xs font-semibold text-wewin-navy outline-none sm:text-sm"
      >
        {(Object.keys(RANGE_LABEL) as Range[]).map((key) => (
          <option key={key} value={key}>
            {RANGE_LABEL[key]}
          </option>
        ))}
      </select>
    </label>
  );
}

export function ContractsApp({
  allowed,
  legalReady,
  legalContext,
}: {
  allowed: string[];
  legalReady: boolean;
  legalContext: boolean;
}) {
  const [tab, changeTab] = useAllowedTab<Tab>(allowed);
  const [keepChat, setKeepChat] = useState(() => tab === "legal");
  const [range, setRange] = useState<Range>("30d");
  const [query, setQuery] = useState("");

  useEffect(() => {
    if (tab === "legal") setKeepChat(true);
  }, [tab]);

  function setTab(id: Tab) {
    if (tab === "legal") setKeepChat(true);
    changeTab(id);
    setQuery("");
  }

  return (
    <div className="overflow-hidden rounded-2xl border border-white/70 shadow-[inset_-1px_0_0_rgb(37_64_160/0.06),0_8px_28px_rgb(13_27_62/0.06)]">
      <PanelTopbar
        kicker="Contracts"
        ariaLabel="Phạm vi Contracts"
        tabs={TABS.filter((item) => allowed.includes(item.id)).map((item) => ({
          id: item.id,
          label: item.label,
          icon:
            item.id === "legal" ? (
              <Scale className="h-3.5 w-3.5 shrink-0" aria-hidden />
            ) : undefined,
        }))}
        activeId={tab}
        onChange={(id) => setTab(id as Tab)}
      />

      <div className="space-y-5 bg-[radial-gradient(120%_40%_at_0%_100%,rgb(212_175_55/0.1),transparent_70%),linear-gradient(180deg,rgb(255_255_255/0.92)_0%,rgb(236_241_255/0.9)_45%,rgb(214_223_249/0.88)_100%)] p-4 sm:p-6">
        {tab === "overview" ? (
          <OverviewTab
            allowed={allowed}
            range={range}
            onRangeChange={setRange}
            onOpenTab={setTab}
          />
        ) : null}

        {allowed.includes("legal") && (tab === "legal" || keepChat) && (
          <div hidden={tab !== "legal"}>
            <LegalAssistant
              ready={legalReady}
              useContext={legalContext}
              isActive={tab === "legal"}
            />
          </div>
        )}

        {tab === "contracts" ? (
          <ListPanel
            title="Danh sách hợp đồng"
            hint={`Chưa có nguồn dữ liệu · ${RANGE_LABEL[range]}`}
            query={query}
            onQuery={setQuery}
            range={range}
            onRangeChange={setRange}
            placeholder="Tìm mã HĐ, đối tác, loại…"
          >
            <EmptyBlock message="Chưa có hợp đồng. Kết nối API/DB khi sẵn sàng." />
          </ListPanel>
        ) : null}

        {tab === "partners" ? (
          <ListPanel
            title="Danh sách đối tác"
            hint={`Chưa có nguồn dữ liệu · ${RANGE_LABEL[range]}`}
            query={query}
            onQuery={setQuery}
            range={range}
            onRangeChange={setRange}
            placeholder="Tìm đối tác, mã, email…"
          >
            <EmptyBlock message="Chưa có đối tác. Kết nối API/DB khi sẵn sàng." />
          </ListPanel>
        ) : null}
      </div>
    </div>
  );
}

function OverviewTab({
  allowed,
  range,
  onRangeChange,
  onOpenTab,
}: {
  allowed: string[];
  range: Range;
  onRangeChange: (next: Range) => void;
  onOpenTab: (tab: Tab) => void;
}) {
  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-wewin-navy sm:text-3xl">
            Tổng quan hợp đồng
          </h1>
          <p className="mt-1 text-sm text-zinc-500">
            Quản lý hợp đồng, đối tác và vòng đời hợp đồng.
          </p>
        </div>
        <RangeSelect range={range} onChange={onRangeChange} />
      </div>

      <section className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        {KPI.map((item) => (
          <article
            key={item.label}
            className="relative overflow-hidden rounded-xl border border-wewin-border bg-white px-4 py-3.5 shadow-sm"
          >
            <div className="flex items-start justify-between gap-2">
              <span className="text-xs font-semibold text-zinc-500">
                {item.label}
              </span>
              <span
                className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg ${item.iconBg}`}
              >
                <item.Icon className="h-4 w-4" aria-hidden />
              </span>
            </div>
            <strong className="mt-2 block text-2xl font-bold tabular-nums text-wewin-navy sm:text-3xl">
              —
            </strong>
            <span className="mt-1 block text-[11px] text-zinc-500">
              Chưa có dữ liệu · {RANGE_LABEL[range]}
            </span>
          </article>
        ))}
      </section>

      <section className="grid gap-4 xl:grid-cols-[minmax(0,1.65fr)_minmax(280px,1fr)]">
        <article className={card}>
          <div className={sectionHead}>
            <div className="flex items-center gap-2">
              <FolderOpen className="h-4 w-4 text-wewin-navy" aria-hidden />
              <h2 className="text-base font-bold text-wewin-navy">
                Thư viện hợp đồng mẫu
              </h2>
            </div>
            <button
              type="button"
              hidden={!allowed.includes("contracts")}
              onClick={() => onOpenTab("contracts")}
              className="inline-flex items-center gap-1 text-sm font-semibold text-wewin-accent-blue hover:underline"
            >
              Xem tất cả
              <ArrowRight className="h-3.5 w-3.5" aria-hidden />
            </button>
          </div>
          <EmptyBlock message="Chưa có mẫu hợp đồng." />
        </article>

        <article className={card}>
          <div className={sectionHead}>
            <div className="flex items-center gap-2">
              <CalendarClock className="h-4 w-4 text-wewin-navy" aria-hidden />
              <h2 className="text-base font-bold text-wewin-navy">
                Nhắc gia hạn
              </h2>
            </div>
          </div>
          <EmptyBlock message="Chưa có nhắc gia hạn." />
        </article>
      </section>

      <section className="grid gap-4 xl:grid-cols-[minmax(0,1.65fr)_minmax(280px,1fr)]">
        <article className={card}>
          <div className={sectionHead}>
            <div className="flex items-center gap-2">
              <FileText className="h-4 w-4 text-wewin-navy" aria-hidden />
              <h2 className="text-base font-bold text-wewin-navy">
                Hợp đồng gần đây
              </h2>
            </div>
            <button
              type="button"
              hidden={!allowed.includes("contracts")}
              onClick={() => onOpenTab("contracts")}
              className="inline-flex items-center gap-1 text-sm font-semibold text-wewin-accent-blue hover:underline"
            >
              Xem tất cả
              <ArrowRight className="h-3.5 w-3.5" aria-hidden />
            </button>
          </div>
          <EmptyBlock message="Chưa có hợp đồng gần đây." />
        </article>

        <article className={card}>
          <div className={sectionHead}>
            <h2 className="text-base font-bold text-wewin-navy">
              Thao tác nhanh
            </h2>
          </div>
          <div className="grid grid-cols-2 gap-3 p-4">
            {QUICK_ACTIONS.filter(
              (action) =>
                action.id === "pdf" ||
                allowed.includes(
                  action.id === "partners" ? "partners" : "contracts",
                ),
            ).map((action) => (
              <button
                key={action.id}
                type="button"
                onClick={() => {
                  if (action.id === "partners") onOpenTab("partners");
                  else if (
                    action.id === "create" ||
                    action.id === "addendum"
                  ) {
                    onOpenTab("contracts");
                  } else if (action.id === "pdf") {
                    window.print();
                  }
                }}
                className="flex min-h-[100px] flex-col items-center justify-center gap-2 rounded-xl border border-wewin-border bg-wewin-bg/50 px-3 py-4 text-center text-sm font-semibold text-wewin-navy transition hover:border-wewin-accent-blue hover:bg-wewin-accent-blue-bg/60"
              >
                <span className="grid h-10 w-10 place-items-center rounded-full bg-wewin-accent-blue-bg text-wewin-navy">
                  <action.Icon className="h-5 w-5" aria-hidden />
                </span>
                {action.label}
              </button>
            ))}
          </div>
        </article>
      </section>

      <section
        id="contract-builder"
        className="overflow-hidden rounded-2xl border border-wewin-border bg-gradient-to-br from-wewin-navy via-[#142852] to-wewin-navy-hover text-white shadow-sm"
      >
        <div className="grid gap-5 p-5 sm:p-6 lg:grid-cols-[auto_minmax(0,1fr)_auto_auto] lg:items-center">
          <div className="hidden h-24 w-32 items-center justify-center rounded-xl border border-white/15 bg-white/5 sm:flex">
            <FileSignature
              className="h-12 w-12 text-wewin-gold-soft"
              aria-hidden
            />
          </div>
          <div className="min-w-0">
            <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-wewin-gold-soft">
              WeWIN Contracts
            </p>
            <h2 className="mt-1 text-xl font-bold">Contract Builder</h2>
            <p className="mt-1 text-sm text-white/75">
              Soạn thảo theo mẫu, phụ lục và xem trước trước khi gửi ký.
            </p>
          </div>
          <ul className="space-y-1.5 text-sm text-white/90">
            {[
              "Chỉnh sửa theo mẫu",
              "Thêm phụ lục linh hoạt",
              "Xem trước trước khi ký",
            ].map((line) => (
              <li key={line} className="flex items-center gap-2">
                <Check
                  className="h-4 w-4 shrink-0 text-wewin-gold-soft"
                  aria-hidden
                />
                {line}
              </li>
            ))}
          </ul>
          <button
            type="button"
            hidden={!allowed.includes("contracts")}
            onClick={() => onOpenTab("contracts")}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-white px-4 py-3 text-sm font-bold text-wewin-navy transition hover:bg-wewin-accent-blue-bg"
          >
            <PencilLine className="h-4 w-4" aria-hidden />
            Xem trước hợp đồng
            <ArrowRight className="h-4 w-4" aria-hidden />
          </button>
        </div>
      </section>
    </>
  );
}

function ListPanel({
  title,
  hint,
  query,
  onQuery,
  range,
  onRangeChange,
  placeholder,
  children,
}: {
  title: string;
  hint: string;
  query: string;
  onQuery: (value: string) => void;
  range: Range;
  onRangeChange: (next: Range) => void;
  placeholder: string;
  children: ReactNode;
}) {
  return (
    <article className={card}>
      <div className={`${sectionHead} flex-wrap`}>
        <div>
          <h2 className="text-base font-bold text-wewin-navy">{title}</h2>
          <p className="mt-0.5 text-xs text-zinc-500">{hint}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <RangeSelect range={range} onChange={onRangeChange} />
          <label className="relative min-w-[220px] flex-1 sm:max-w-xs">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400"
              aria-hidden
            />
            <input
              value={query}
              onChange={(e) => onQuery(e.target.value)}
              placeholder={placeholder}
              className="min-h-10 w-full rounded-lg border border-wewin-border bg-white py-2 pl-9 pr-3 text-sm outline-none focus:border-wewin-accent-blue"
            />
          </label>
        </div>
      </div>
      <div className="overflow-x-auto p-2 sm:p-3">{children}</div>
    </article>
  );
}
