/** Client-safe structured payload stored on ZaloDeskMessage.meta. */

import { parseDeskStyleRanges, type DeskStyleRange } from "@/lib/zalo-desk/text-styles";

export type DeskQuoteMeta = {
  zaloMsgId?: string;
  cliMsgId?: string;
  fromId?: string;
  fromName?: string;
  body: string;
};

export type DeskEcardKind = "birthday" | "friend" | "generic";

export type DeskEcardMeta = {
  kind: DeskEcardKind;
  title: string;
  description: string;
  stickerId?: number;
  cateId?: number;
  stickerType?: number;
};

export type DeskLocationMeta = {
  lat?: number;
  lng?: number;
  address?: string;
};

export type DeskContactMeta = {
  uid?: string;
  name?: string;
  phone?: string;
};

export type DeskBankMeta = {
  bankName?: string;
  accountNumber?: string;
  accountName?: string;
};

export type DeskOaItemMeta = {
  title: string;
  description?: string;
  href?: string;
  thumb?: string;
};

export type DeskLinkMeta = {
  title?: string;
  description?: string;
  src?: string;
};

function sameHttpUrl(left: string, right: string) {
  try {
    return new URL(left).href === new URL(right).href;
  } catch {
    return left === right;
  }
}

/** User caption left after Zalo's URL, title, and page description are removed. */
export function deskLinkCaption(body: string, url?: string | null, link?: DeskLinkMeta | null): string {
  const page = (url ?? "").trim();
  const title = link?.title?.trim() || "";
  const description = link?.description?.trim() || "";
  return body
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => {
      if (!line) return false;
      const bare = line.replace(/[.,;!]+$/, "");
      if (page && /^https?:\/\//i.test(bare) && sameHttpUrl(bare, page)) return false;
      if (title && line === title) return false;
      if (description && line === description) return false;
      return true;
    })
    .join("\n");
}

/** Short list label: caption, then page title, then the URL. */
export function deskLinkSnippet(input: {
  body: string;
  url?: string | null;
  link?: DeskLinkMeta | null;
}): string {
  return (
    deskLinkCaption(input.body, input.url, input.link) ||
    input.link?.title?.trim() ||
    input.url?.trim() ||
    input.body
  ).slice(0, 500);
}

export type DeskMessageMeta = {
  quote?: DeskQuoteMeta;
  ecard?: DeskEcardMeta;
  location?: DeskLocationMeta;
  contact?: DeskContactMeta;
  bank?: DeskBankMeta;
  oa?: { items: DeskOaItemMeta[] };
  link?: DeskLinkMeta;
  styles?: DeskStyleRange[];
};

/** Zalo parseLink often returns a generic chain-icon PNG instead of a page image. */
export function isGenericLinkThumb(url: string | null | undefined): boolean {
  const raw = (url ?? "").trim();
  if (!raw) return false;
  if (/feed_thumb_link/i.test(raw)) return true;
  const encoded = raw.match(/aHR0[A-Za-z0-9+/=_-]{16,}/)?.[0];
  if (!encoded) return false;
  try {
    const padded = encoded.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((encoded.length + 3) % 4);
    const decoded = typeof atob === "function"
      ? atob(padded)
      : "";
    return /feed_thumb_link/i.test(decoded);
  } catch {
    return false;
  }
}

export type DeskReactionDto = {
  icon: string;
  fromId: string;
  fromName: string;
};

const ZALO_ICON: Record<string, string> = {
  "/-strong": "LIKE",
  "/-heart": "HEART",
  ":>": "HAHA",
  ":o": "WOW",
  ":-(": "CRY",
  ":-((": "CRY",
  ":-h": "ANGRY",
};

export function deskIconFromZalo(icon: string | null | undefined): string | null {
  const raw = (icon ?? "").trim();
  if (!raw) return null;
  if (["LIKE", "HEART", "HAHA", "WOW", "CRY", "ANGRY"].includes(raw)) return raw;
  return ZALO_ICON[raw] ?? (raw.length <= 16 ? raw : null);
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function text(value: unknown, max = 500): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, max) : undefined;
}

function num(value: unknown): number | undefined {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isFinite(n) ? n : undefined;
}

export function parseDeskMessageMeta(value: unknown): DeskMessageMeta | null {
  const raw = asRecord(value);
  if (!raw) return null;
  const meta: DeskMessageMeta = {};
  const quote = asRecord(raw.quote);
  const quoteBody = text(quote?.body, 4000);
  if (quote && quoteBody) {
    meta.quote = {
      body: quoteBody,
      zaloMsgId: text(quote.zaloMsgId, 64),
      cliMsgId: text(quote.cliMsgId, 64),
      fromId: text(quote.fromId, 64),
      fromName: text(quote.fromName, 120),
    };
  }
  const ecard = asRecord(raw.ecard);
  if (ecard) {
    const kind = ecard.kind === "birthday" || ecard.kind === "friend" ? ecard.kind : "generic";
    meta.ecard = {
      kind,
      title: text(ecard.title, 200) || "",
      description: text(ecard.description, 500) || "",
      stickerId: num(ecard.stickerId),
      cateId: num(ecard.cateId),
      stickerType: num(ecard.stickerType),
    };
  }
  const location = asRecord(raw.location);
  if (location) {
    meta.location = {
      lat: num(location.lat),
      lng: num(location.lng),
      address: text(location.address, 300),
    };
  }
  const contact = asRecord(raw.contact);
  if (contact) {
    meta.contact = {
      uid: text(contact.uid, 64),
      name: text(contact.name, 120),
      phone: text(contact.phone, 32),
    };
  }
  const bank = asRecord(raw.bank);
  if (bank) {
    meta.bank = {
      bankName: text(bank.bankName, 80),
      accountNumber: text(bank.accountNumber, 40),
      accountName: text(bank.accountName, 120),
    };
  }
  const link = asRecord(raw.link);
  if (link) {
    const title = text(link.title, 300);
    const description = text(link.description, 500);
    const src = text(link.src, 200);
    if (title || description || src) {
      meta.link = { title, description, src };
    }
  }
  const oa = asRecord(raw.oa);
  if (oa && Array.isArray(oa.items)) {
    meta.oa = {
      items: oa.items.slice(0, 8).flatMap((item) => {
        const row = asRecord(item);
        const title = text(row?.title, 200);
        if (!title) return [];
        return [{
          title,
          description: text(row?.description, 300),
          href: text(row?.href, 500),
          thumb: text(row?.thumb, 500),
        }];
      }),
    };
  }
  const styles = parseDeskStyleRanges(raw.styles, 4000);
  if (styles.length > 0) meta.styles = styles;
  return Object.keys(meta).length ? meta : null;
}

export function mergeDeskMessageMeta(
  base: DeskMessageMeta | null | undefined,
  extra: DeskMessageMeta | null | undefined,
): DeskMessageMeta | null {
  if (!base && !extra) return null;
  return parseDeskMessageMeta({ ...(base ?? {}), ...(extra ?? {}) });
}
