/** Client-safe helpers for searching Zalo Desk threads by phone number. */

export function deskPhoneDigits(query: string): string | null {
  const trimmed = query.trim();
  if (!trimmed || !/^[\d\s.+()-]+$/.test(trimmed)) return null;
  const digits = trimmed.replace(/\D/g, "");
  if (digits.length < 8 || digits.length > 12) return null;
  return digits;
}

export function deskPhoneSearchVariants(digits: string): string[] {
  const variants = new Set<string>([digits]);
  if (digits.startsWith("84") && digits.length >= 10) {
    variants.add(`0${digits.slice(2)}`);
  }
  if (digits.startsWith("0") && digits.length >= 9) {
    variants.add(`84${digits.slice(1)}`);
  }
  return [...variants];
}

export function deskPhoneMatches(phone: string | null | undefined, query: string): boolean {
  const digits = deskPhoneDigits(query);
  if (!digits || !phone) return false;
  const stored = phone.replace(/\D/g, "");
  if (!stored) return false;
  return deskPhoneSearchVariants(digits).some(
    (variant) => stored.includes(variant) || variant.includes(stored),
  );
}
