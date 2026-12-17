import { canSee, tabsFor } from "@/lib/page-access";
import nextDynamic from "next/dynamic";
import { notFound, redirect } from "next/navigation";
import { AdminShell } from "@/components/admin-shell";
import { PanelLoadingFallback } from "@/components/loading-fallback";
import { ProductWorkspace } from "@/components/product-workspace";
import {
  CAMBRIDGE_PLACEMENT_ADMIN_HREF,
  getProduct,
  getProductPublicSiteUrl,
  listProducts,
} from "@/lib/products";
import { requirePanelPage } from "@/lib/require-admin-page";

export const dynamic = "force-dynamic";

type IeltsPlacementTab = "ielts" | "cambridge";

function parseIeltsPlacementTab(
  value: string | string[] | undefined,
): IeltsPlacementTab {
  const raw = Array.isArray(value) ? value[0] : value;
  return raw === "cambridge" ? "cambridge" : "ielts";
}

const DailyTalkPanel = nextDynamic(
  () =>
    import("@/components/dailytalk-panel").then((m) => ({
      default: m.DailyTalkPanel,
    })),
  { loading: () => <PanelLoadingFallback /> },
);
const ExamPanel = nextDynamic(
  () =>
    import("@/components/exam-panel").then((m) => ({ default: m.ExamPanel })),
  { loading: () => <PanelLoadingFallback /> },
);
const ToeicPanel = nextDynamic(
  () =>
    import("@/components/toeic-panel").then((m) => ({ default: m.ToeicPanel })),
  { loading: () => <PanelLoadingFallback /> },
);
const VstepPanel = nextDynamic(
  () =>
    import("@/components/vstep-panel").then((m) => ({ default: m.VstepPanel })),
  { loading: () => <PanelLoadingFallback /> },
);
const PlacementPanel = nextDynamic(
  () =>
    import("@/components/placement-panel").then((m) => ({
      default: m.PlacementPanel,
    })),
  { loading: () => <PanelLoadingFallback /> },
);
const IeltsPlacementTabs = nextDynamic(
  () =>
    import("@/components/ielts-placement-tabs").then((m) => ({
      default: m.IeltsPlacementTabs,
    })),
  { loading: () => <PanelLoadingFallback /> },
);

type Props = {
  params: Promise<{ product: string }>;
  searchParams: Promise<{ tab?: string | string[] }>;
};

export default async function ProductAdminPage({ params, searchParams }: Props) {
  const { product: productId } = await params;
  if (productId === "cambridge") {
    redirect(CAMBRIDGE_PLACEMENT_ADMIN_HREF);
  }

  const product = getProduct(productId);
  if (!product) notFound();

  let ieltsTab: IeltsPlacementTab | null = null;
  if (product.id === "ielts") {
    const rawTab = (await searchParams).tab;
    const raw = Array.isArray(rawTab) ? rawTab[0] : rawTab;
    if (raw && raw !== "ielts" && raw !== "cambridge") {
      redirect("/p/ielts?tab=ielts");
    }
    ieltsTab = parseIeltsPlacementTab(raw);
  }

  const user = await requirePanelPage(
    ieltsTab === "cambridge" ? CAMBRIDGE_PLACEMENT_ADMIN_HREF : product.href,
  );
  if (ieltsTab === "ielts" && !canSee(user, "ielts.ielts")) redirect(CAMBRIDGE_PLACEMENT_ADMIN_HREF);
  const products = listProducts();
  const publicSiteUrl = getProductPublicSiteUrl(product.id);

  /** DailyTalk admin console is native (hub API), not Placement + iframe. */
  if (product.id === "dailytalk") {
    return (
      <AdminShell user={user} products={products} active={product.id}>
        <DailyTalkPanel
          allowed={tabsFor(user, "dailytalk")}
          title="DailyTalk · Quản trị"
          lead={product.descriptionVi}
          publicSiteUrl={publicSiteUrl}
        />
      </AdminShell>
    );
  }

  let history: React.ReactNode;
  if (product.id === "exam") {
    history = (
      <ExamPanel title="Lịch sử luyện thi · Cambridge" lead={product.descriptionVi} />
    );
  } else if (product.id === "toeic") {
    history = (
      <ToeicPanel title="Lịch sử làm bài · TOEIC" lead={product.descriptionVi} />
    );
  } else if (product.id === "vstep") {
    history = (
      <VstepPanel title="Lịch sử làm bài · VSTEP" lead={product.descriptionVi} />
    );
  } else if (product.id === "ielts") {
    history = <IeltsPlacementTabs allowed={tabsFor(user, "ielts")} tab={ieltsTab ?? "ielts"} />;
  } else {
    history = (
      <PlacementPanel
        source={product.id}
        title={`Kết quả Placement · ${product.nameVi}`}
        lead={product.descriptionVi}
      />
    );
  }

  return (
    <AdminShell user={user} products={products} active={product.id}>
      <ProductWorkspace
        productId={product.id}
        productName={product.nameVi}
        publicSiteUrl={publicSiteUrl}
      >
        {history}
      </ProductWorkspace>
    </AdminShell>
  );
}
