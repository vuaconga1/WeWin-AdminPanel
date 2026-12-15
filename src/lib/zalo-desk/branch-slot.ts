export type ZaloDeskBranchSlot = "XVNT" | "NTL";

/** Hub tabs: OA inbox, campus Desk slots (admin), or personal Desk (office). */
export type ZaloHubTab = "oa" | "xvnt" | "ntl" | "desk";

export const ZALO_DESK_BRANCH_SLOTS: ZaloDeskBranchSlot[] = ["XVNT", "NTL"];

export function isZaloDeskCampusLabel(label: string | null | undefined): boolean {
  const key = (label ?? "").trim().toUpperCase();
  return key === "XVNT" || key === "NTL";
}

export type ParseZaloHubTabOpts = {
  canCampus: boolean;
  canPersonalDesk: boolean;
};

export function parseZaloHubTab(
  raw: string | null | undefined,
  opts: ParseZaloHubTabOpts,
): ZaloHubTab {
  if (raw === "oa") return "oa";

  if (opts.canCampus) {
    if (raw === "ntl") return "ntl";
    // Legacy `desk` maps to XVNT campus slot for admins.
    if (raw === "xvnt" || raw === "desk") return "xvnt";
    return "xvnt";
  }

  if (opts.canPersonalDesk) {
    if (raw === "desk" || raw === "xvnt" || raw === "ntl") return "desk";
    return "oa";
  }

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
