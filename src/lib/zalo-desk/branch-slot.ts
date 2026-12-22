export type ZaloDeskBranchSlot = "XVNT" | "NTL";

export const PERSONAL_DESK_LABEL = "PERSONAL";

/** Hub tabs: OA inbox, shared campus Desk slots, personal Zalo, Messenger, Chat History. */
export type ZaloHubTab =
  | "oa"
  | "xvnt"
  | "ntl"
  | "desk"
  | "personal"
  | "messenger"
  | "history";

export const ZALO_DESK_BRANCH_SLOTS: ZaloDeskBranchSlot[] = ["XVNT", "NTL"];

export function isZaloDeskCampusLabel(label: string | null | undefined): boolean {
  const key = (label ?? "").trim().toUpperCase();
  return key === "XVNT" || key === "NTL";
}

export function isPersonalDeskLabel(label: string | null | undefined): boolean {
  return (label ?? "").trim().toUpperCase() === PERSONAL_DESK_LABEL;
}

export type ParseZaloHubTabOpts = {
  canOa?: boolean;
  canCampus: boolean;
  campus?: ZaloDeskBranchSlot | null;
  canPersonalDesk: boolean;
  canMessenger?: boolean;
  canHistory?: boolean;
};

function fallbackTab(opts: ParseZaloHubTabOpts): ZaloHubTab {
  if (opts.canOa !== false) return "oa";
  if (opts.canCampus) return opts.campus === "NTL" ? "ntl" : "xvnt";
  if (opts.canPersonalDesk) return "personal";
  if (opts.canMessenger) return "messenger";
  if (opts.canHistory) return "history";
  return "oa";
}

export function parseZaloHubTab(
  raw: string | null | undefined,
  opts: ParseZaloHubTabOpts,
): ZaloHubTab {
  if (raw === "oa" && opts.canOa !== false) return "oa";
  if (raw === "messenger" && opts.canMessenger) return "messenger";
  if (raw === "history" && opts.canHistory) return "history";
  if (raw === "personal" && opts.canPersonalDesk) return "personal";
  if (raw === "desk" && opts.canPersonalDesk && !opts.canCampus) return "personal";

  if (opts.canCampus) {
    if (opts.campus) return opts.campus === "NTL" ? "ntl" : "xvnt";
    if (raw === "ntl") return "ntl";
    if (raw === "xvnt" || raw === "desk") return "xvnt";
    return "xvnt";
  }

  return fallbackTab(opts);
}

type AccountLike = {
  id: string;
  label: string;
  displayName: string | null;
  status: string;
};

function sortDeskAccountsById<T extends { id: string }>(accounts: T[]): T[] {
  return [...accounts].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** Campus nicks share the exact slot label (NTL / XVNT), oldest id first. */
export function listDeskAccountsForBranch<T extends AccountLike>(
  accounts: T[],
  branch: ZaloDeskBranchSlot,
): T[] {
  return sortDeskAccountsById(accounts.filter((account) => account.label === branch));
}

export function listPersonalDeskAccounts<T extends AccountLike>(accounts: T[]): T[] {
  return sortDeskAccountsById(accounts.filter((account) => isPersonalDeskLabel(account.label)));
}

/** Default campus nick: first matching label by ascending id. */
export function matchDeskAccountForBranch(
  accounts: AccountLike[],
  branch: ZaloDeskBranchSlot,
): AccountLike | null {
  return listDeskAccountsForBranch(accounts, branch)[0] ?? null;
}
