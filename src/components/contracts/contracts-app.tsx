"use client";

import { useState, type ReactNode } from "react";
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
  Search,
  Users,
} from "lucide-react";

type Tab = "overview" | "contracts" | "partners";
type Range = "7d" | "30d" | "month";

const KPI = [
  {
    label: "Mẫu hợp đồng",
    Icon: FolderOpen,
    tone: "border-sky-200 bg-sky-50/70 text-sky-800",
    iconBg: "bg-sky-100 text-sky-700",
  },
  {
    label: "Hợp đồng đang hiệu lực",
    Icon: CheckCircle2,
    tone: "border-emerald-200 bg-emerald-50/70 text-emerald-800",
    iconBg: "bg-emerald-100 text-emerald-700",
  },
  {
    label: "Sắp hết hạn",
    Icon: CalendarClock,
    tone: "border-amber-200 bg-amber-50/70 text-amber-900",
    iconBg: "bg-amber-100 text-amber-800",
  },
  {
    label: "Đối tác",
    Icon: Users,
    tone: "border-violet-200 bg-violet-50/70 text-violet-800",
    iconBg: "bg-violet-100 text-violet-700",
  },
] as const;

const QUICK_ACTIONS = [
  {
    id: "create",
    label: "Tạo hợp đồng",
    Icon: FilePlus2,
    tone: "border-sky-200 bg-sky-50/80 text-sky-900 hover:bg-sky-100/80",
    icon: "bg-sky-100 text-sky-700",
  },
  {
    id: "pdf",
    label: "Xuất PDF",
    Icon: FileText,
    tone: "border-emerald-200 bg-emerald-50/80 text-emerald-900 hover:bg-emerald-100/80",
    icon: "bg-emerald-100 text-emerald-700",
  },
  {
    id: "partners",
    label: "Quản lý đối tác",
    Icon: Building2,
    tone: "border-violet-200 bg-violet-50/80 text-violet-900 hover:bg-violet-100/80",
    icon: "bg-violet-100 text-violet-700",
  },
  {
    id: "addendum",
    label: "Tạo phụ lục",
    Icon: Layers,
    tone: "border-amber-200 bg-amber-50/80 text-amber-950 hover:bg-amber-100/80",
    icon: "bg-amber-100 text-amber-800",
  },
] as const;

const RANGE_LABEL: Record<Range, string> = {
  "7d": "7 ngày qua",
  "30d": "30 ngày qua",
  month: "Tháng này",
};

const card = "rounded-xl border border-wewin-border bg-white shadow-sm";
const sectionHead =
  "flex items-center justify-between gap-3 border-b border-wewin-border/80 px-4 py-3";

function EmptyBlock({ message }: { message: string }) {
  return (
    <p className="px-4 py-10 text-center text-sm text-zinc-500">{message}</p>
  );
}

export function ContractsApp({ allowed }: { allowed: string[] }) {
  const [activeTab, setTab] = useState<Tab>(allowed[0] as Tab);
  const tab = allowed.includes(activeTab) ? activeTab : allowed[0];
  const [range, setRange] = useState<Range>("30d");
  const [query, setQuery] = useState("");

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div className="min-w-0">
          <div className="flex items-start gap-3">
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-wewin-accent-blue-bg text-wewin-navy">
              <FileSignature className="h-5 w-5" aria-hidden />
            </span>
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-wewin-navy sm:text-3xl">
                Contracts
              </h1>
              <p className="mt-1 text-sm text-zinc-500">
                Quản lý hợp đồng, đối tác và vòng đời hợp đồng.
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <nav
            role="tablist"
            aria-label="Phạm vi Contracts"
            className="inline-flex flex-wrap gap-1 rounded-xl border border-wewin-border bg-white p-1 shadow-sm"
          >
            {(
              [
                ["overview", "Tổng quan"],
                ["contracts", "Hợp đồng"],
                ["partners", "Đối tác"],
              ] as const
            ).filter(([id]) => allowed.includes(id)).map(([id, label]) => {
              const active = tab === id;
              return (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => {
                    setTab(id);
                    setQuery("");
                  }}
                  className={`rounded-lg px-3.5 py-2 text-sm font-semibold transition ${
                    active
                      ? "bg-wewin-navy text-white"
                      : "text-zinc-600 hover:bg-zinc-50 hover:text-wewin-navy"
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </nav>

          <label className="inline-flex items-center gap-2 rounded-xl border border-wewin-border bg-white px-3 py-2 text-sm shadow-sm">
            <span className="sr-only">Khoảng thời gian</span>
            <select
              value={range}
              onChange={(e) => setRange(e.target.value as Range)}
              className="bg-transparent font-semibold text-wewin-navy outline-none"
            >
              {(Object.keys(RANGE_LABEL) as Range[]).map((key) => (
                <option key={key} value={key}>
                  {RANGE_LABEL[key]}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      {tab === "overview" ? <OverviewTab allowed={allowed} onOpenTab={setTab} /> : null}

      {tab === "contracts" ? (
        <ListPanel
          title="Danh sách hợp đồng"
          hint={`Chưa có nguồn dữ liệu · ${RANGE_LABEL[range]}`}
          query={query}
          onQuery={setQuery}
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
          placeholder="Tìm đối tác, mã, email…"
        >
          <EmptyBlock message="Chưa có đối tác. Kết nối API/DB khi sẵn sàng." />
        </ListPanel>
      ) : null}
    </div>
  );
}

function OverviewTab({ allowed, onOpenTab }: { allowed: string[]; onOpenTab: (tab: Tab) => void }) {
  return (
    <>
      <section className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        {KPI.map((item) => (
          <article
            key={item.label}
            className={`relative min-h-[118px] overflow-hidden rounded-xl border px-4 py-3 shadow-sm ${item.tone}`}
          >
            <div className="flex items-start justify-between gap-2">
              <span
                className={`grid h-9 w-9 place-items-center rounded-full ${item.iconBg}`}
              >
                <item.Icon className="h-4 w-4" aria-hidden />
              </span>
              <span className="text-xs font-bold tabular-nums text-zinc-400">
                —
              </span>
            </div>
            <p className="mt-3 text-xs font-semibold text-zinc-600">
              {item.label}
            </p>
            <strong className="mt-1 block text-3xl font-bold tabular-nums text-wewin-navy">
              —
            </strong>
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
              hidden={!allowed.includes("contracts")} onClick={() => onOpenTab("contracts")}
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

      <section className="grid gap-4 xl:grid-cols-[minmax(0,1.65fr)_minmax(260px,1fr)]">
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
              hidden={!allowed.includes("contracts")} onClick={() => onOpenTab("contracts")}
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
            {QUICK_ACTIONS.filter(action => action.id === "pdf" || allowed.includes(action.id === "partners" ? "partners" : "contracts")).map((action) => (
              <button
                key={action.id}
                type="button"
                onClick={() => {
                  if (action.id === "partners") onOpenTab("partners");
                  else if (action.id === "create" || action.id === "addendum") {
                    onOpenTab("contracts");
                  } else if (action.id === "pdf") {
                    window.print();
                  }
                }}
                className={`flex min-h-[104px] flex-col items-center justify-center gap-2 rounded-xl border px-3 py-4 text-center text-sm font-semibold transition ${action.tone}`}
              >
                <span
                  className={`grid h-10 w-10 place-items-center rounded-full ${action.icon}`}
                >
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
                  className="h-4 w-4 shrink-0 text-emerald-300"
                  aria-hidden
                />
                {line}
              </li>
            ))}
          </ul>
          <button
            type="button"
            hidden={!allowed.includes("contracts")} onClick={() => onOpenTab("contracts")}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-white px-4 py-3 text-sm font-bold text-wewin-navy hover:bg-wewin-accent-blue-bg"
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
  placeholder,
  children,
}: {
  title: string;
  hint: string;
  query: string;
  onQuery: (value: string) => void;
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
        <label className="relative min-w-[220px] flex-1 sm:max-w-xs">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400"
            aria-hidden
          />
          <input
            value={query}
            onChange={(e) => onQuery(e.target.value)}
            placeholder={placeholder}
            className="w-full rounded-lg border border-wewin-border bg-white py-2 pl-9 pr-3 text-sm outline-none focus:border-wewin-accent-blue"
          />
        </label>
      </div>
      <div className="overflow-x-auto p-2 sm:p-3">{children}</div>
    </article>
  );
}
