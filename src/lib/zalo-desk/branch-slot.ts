export type ZaloDeskBranchSlot = "XVNT" | "NTL";

export type ZaloHubTab = "oa" | "xvnt" | "ntl";

export const ZALO_DESK_BRANCH_SLOTS: ZaloDeskBranchSlot[] = ["XVNT", "NTL"];

export function parseZaloHubTab(
  raw: string | null | undefined,
  canDesk: boolean,
): ZaloHubTab {
  if (raw === "oa") return "oa";
  if (raw === "ntl" && canDesk) return "ntl";
  // Legacy `desk` maps to XVNT campus slot.
  if ((raw === "xvnt" || raw === "desk") && canDesk) return "xvnt";
  if (canDesk) return "xvnt";
  return "oa";
}

type AccountLike = {
  id: string;
  label: string;
  displayName: string | null;
  status: string;
};

/** Prefer exact label, then any label/displayName containing the branch key. */
export function matchDeskAccountForBranch(
  accounts: AccountLike[],
  branch: ZaloDeskBranchSlot,
): AccountLike | null {
  const key = branch.toUpperCase();
  const exact = accounts.find(
    (a) => a.label.trim().toUpperCase() === key,
  );
  if (exact) return exact;

  const loose = accounts.filter((a) => {
    const hay = `${a.label} ${a.displayName ?? ""}`.toUpperCase();
    return hay.includes(key);
  });
  const connected = loose.find((a) => a.status === "CONNECTED");
  return connected ?? loose[0] ?? null;
}
