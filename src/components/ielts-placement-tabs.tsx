import Link from "next/link";
import { PlacementPanel } from "@/components/placement-panel";
import {
  CAMBRIDGE_PLACEMENT_ADMIN_HREF,
  getProduct,
} from "@/lib/products";

export type IeltsPlacementTab = "ielts" | "cambridge";

const TABS: { id: IeltsPlacementTab; label: string; href: string }[] = [
  { id: "ielts", label: "IELTS", href: "/p/ielts?tab=ielts" },
  {
    id: "cambridge",
    label: "Placement Test",
    href: CAMBRIDGE_PLACEMENT_ADMIN_HREF,
  },
];

export function parseIeltsPlacementTab(
  value: string | string[] | undefined,
): IeltsPlacementTab {
  const raw = Array.isArray(value) ? value[0] : value;
  return raw === "cambridge" ? "cambridge" : "ielts";
}

/** IELTS admin page switcher: IELTS placement vs Cambridge Placement Test. */
export function IeltsPlacementTabs({ tab, allowed }: { tab: IeltsPlacementTab; allowed: string[] }) {
  const product = getProduct(tab);
  const title = `Kết quả Placement · ${product?.nameVi ?? "IELTS"}`;
  const lead = product?.descriptionVi;

  return (
    <div className="space-y-4">
      <nav
        role="tablist"
        aria-label="Nguồn Placement"
        className="inline-flex max-w-full flex-wrap gap-1 rounded-full border border-wewin-border bg-white p-1 shadow-sm"
      >
        {TABS.filter(item => allowed.includes(item.id)).map((item) => {
          const active = item.id === tab;
          return (
            <Link
              key={item.id}
              href={item.href}
              role="tab"
              aria-selected={active}
              scroll={false}
              className={`inline-flex min-h-9 items-center rounded-full px-4 text-sm font-semibold transition ${
                active
                  ? "bg-wewin-navy text-white"
                  : "text-zinc-600 hover:bg-zinc-50 hover:text-zinc-900"
              }`}
            >
              {item.label}
            </Link>
          );
        })}
      </nav>

      <div role="tabpanel" aria-label={tab === "cambridge" ? "Placement Test" : "IELTS"}>
        <PlacementPanel
          key={tab}
          source={tab}
          sourceLabel={product?.nameVi}
          title={title}
          lead={lead}
        />
      </div>
    </div>
  );
}
