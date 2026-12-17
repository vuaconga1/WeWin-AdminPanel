export type ZaloDeskBranchSlot = "XVNT" | "NTL";

/** Hub tabs: OA inbox, shared campus Desk slots, and the legacy personal Desk URL. */
export type ZaloHubTab = "oa" | "xvnt" | "ntl" | "desk";

export const ZALO_DESK_BRANCH_SLOTS: ZaloDeskBranchSlot[] = ["XVNT", "NTL"];

export function isZaloDeskCampusLabel(label: string | null | undefined): boolean {
  const key = (label ?? "").trim().toUpperCase();
  return key === "XVNT" || key === "NTL";
}

export type ParseZaloHubTabOpts = {
  canOa?: boolean;
  canCampus: boolean;
  campus?: ZaloDeskBranchSlot | null;
  canPersonalDesk: boolean;
};

export function parseZaloHubTab(
  raw: string | null | undefined,
  opts: ParseZaloHubTabOpts,
): ZaloHubTab {
  if (raw === "oa" && opts.canOa !== false) return "oa";

  if (opts.canCampus) {
    if (opts.campus) return opts.campus === "NTL" ? "ntl" : "xvnt";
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

/** All campus members select the same exact shared slot, even with legacy duplicates. */
export function matchDeskAccountForBranch(
  accounts: AccountLike[],
  branch: ZaloDeskBranchSlot,
): AccountLike | null {
  return accounts.filter((account) => account.label === branch)
    .sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)[0] ?? null;
}
