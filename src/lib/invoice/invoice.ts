/**
 * E-invoice request details for the public /xuat-hoa-don form.
 * Pure validation shared by the form (inline errors) and the API (source of truth).
 */

export type InvoiceInfo = {
  fullName: string;
  /** Căn cước công dân: exactly 12 digits. Empty when billing with taxCode. */
  idNumber: string;
  address: string;
  /** Normalized to the local 10-digit form (0xxxxxxxxx). */
  phone: string;
  /** Mã số thuế: 10 digits, 10 digits + "-" + 3-digit branch, or 12 digits. Empty when billing with idNumber. */
  taxCode: string;
  email: string;
  /** Optional; empty string when the buyer is an individual. */
  company: string;
};

export type InvoiceField = keyof InvoiceInfo;

export type InvoiceErrorCode =
  | "REQUIRED"
  | "INVALID_FULL_NAME"
  | "INVALID_ID_NUMBER"
  | "INVALID_ADDRESS"
  | "INVALID_PHONE"
  | "INVALID_TAX_CODE"
  | "ID_TAX_EXCLUSIVE"
  | "INVALID_EMAIL"
  | "EMAIL_TYPO"
  | "TOO_LONG";

export type InvoiceFieldError = { code: InvoiceErrorCode; message: string };
export type InvoiceFieldErrors = Partial<Record<InvoiceField, InvoiceFieldError>>;

export const INVOICE_FIELDS: InvoiceField[] = [
  "fullName",
  "idNumber",
  "taxCode",
  "company",
  "address",
  "phone",
  "email",
];

export const INVOICE_LABELS: Record<InvoiceField, string> = {
  fullName: "Họ và tên người nhận hóa đơn",
  idNumber: "Căn cước công dân",
  address: "Địa chỉ",
  phone: "Số điện thoại",
  taxCode: "Mã số thuế",
  email: "Email nhận hóa đơn",
  company: "Tên công ty",
};

export const INVOICE_LIMITS = { fullName: 100, address: 250, email: 200, company: 200 } as const;

export type InvoiceResult = { ok: true; value: InvoiceInfo } | { ok: false; errors: InvoiceFieldErrors };

const EMAIL_PATTERN = /^[a-z0-9._%+-]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/;
const COMMON_EMAIL_TYPOS: Record<string, string> = {
  "gmai.com": "gmail.com",
  "gmial.com": "gmail.com",
  "gmail.co": "gmail.com",
  "gmail.con": "gmail.com",
  "gmal.com": "gmail.com",
  "gamil.com": "gmail.com",
  "gnail.com": "gmail.com",
  "yahooo.com": "yahoo.com",
  "yaho.com": "yahoo.com",
  "hotmial.com": "hotmail.com",
  "hotmai.com": "hotmail.com",
  "outlok.com": "outlook.com",
};

const ID_TAX_EXCLUSIVE_MSG = "Chỉ nhập Căn cước công dân hoặc Mã số thuế, không nhập cả hai.";
const ID_OR_TAX_REQUIRED_MSG = "Nhập Căn cước công dân hoặc Mã số thuế (chỉ một trong hai).";

function text(value: unknown): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
}

function required(): InvoiceFieldError {
  return { code: "REQUIRED", message: "Vui lòng nhập thông tin này." };
}

function normalizePhone(raw: string): string | null {
  const compact = raw.replace(/[\s.()-]/g, "");
  const match = compact.match(/^(?:\+84|84|0)(\d{9})$/);
  if (!match) return null;
  // Mobile numbers start with 3, 5, 7, 8 or 9; 2xx are landlines, which parents rarely use.
  return /^[35789]/.test(match[1]) ? `0${match[1]}` : null;
}

/** Validates and normalizes the raw form values; every required field must be present and well-formed. */
export function validateInvoice(input: unknown): InvoiceResult {
  const raw = (typeof input === "object" && input !== null ? input : {}) as Record<string, unknown>;
  const errors: InvoiceFieldErrors = {};

  const fullName = text(raw.fullName);
  if (!fullName) errors.fullName = required();
  else if (fullName.length > INVOICE_LIMITS.fullName)
    errors.fullName = { code: "TOO_LONG", message: `Tối đa ${INVOICE_LIMITS.fullName} ký tự.` };
  else if (!/^[\p{L}][\p{L}\s.'-]*$/u.test(fullName) || fullName.split(" ").length < 2)
    errors.fullName = { code: "INVALID_FULL_NAME", message: "Nhập đầy đủ họ và tên (chỉ gồm chữ cái)." };

  const idNumber = text(raw.idNumber).replace(/\s/g, "");
  const taxCode = text(raw.taxCode).replace(/\s/g, "");

  // CCCD and tax code are mutually exclusive: fill exactly one.
  if (idNumber && taxCode) {
    errors.idNumber = { code: "ID_TAX_EXCLUSIVE", message: ID_TAX_EXCLUSIVE_MSG };
    errors.taxCode = { code: "ID_TAX_EXCLUSIVE", message: ID_TAX_EXCLUSIVE_MSG };
  } else if (!idNumber && !taxCode) {
    errors.idNumber = { code: "REQUIRED", message: ID_OR_TAX_REQUIRED_MSG };
    errors.taxCode = { code: "REQUIRED", message: ID_OR_TAX_REQUIRED_MSG };
  } else if (idNumber) {
    if (!/^\d{12}$/.test(idNumber))
      errors.idNumber = { code: "INVALID_ID_NUMBER", message: "Căn cước công dân gồm đúng 12 chữ số." };
  } else if (!/^(\d{10}(-\d{3})?|\d{12})$/.test(taxCode)) {
    errors.taxCode = {
      code: "INVALID_TAX_CODE",
      message: "Mã số thuế gồm 10 số (hoặc 10 số-3 số chi nhánh, hoặc 12 số).",
    };
  }

  const address = text(raw.address);
  if (!address) errors.address = required();
  else if (address.length > INVOICE_LIMITS.address)
    errors.address = { code: "TOO_LONG", message: `Tối đa ${INVOICE_LIMITS.address} ký tự.` };
  else if (address.length < 10)
    errors.address = { code: "INVALID_ADDRESS", message: "Nhập địa chỉ đầy đủ (số nhà, đường, phường/xã, tỉnh/thành)." };

  const phoneRaw = text(raw.phone);
  const phone = normalizePhone(phoneRaw);
  if (!phoneRaw) errors.phone = required();
  else if (!phone)
    errors.phone = { code: "INVALID_PHONE", message: "Số điện thoại di động không hợp lệ (ví dụ 0901234567)." };

  const email = text(raw.email).toLowerCase();
  if (!email) errors.email = required();
  else if (email.length > INVOICE_LIMITS.email)
    errors.email = { code: "TOO_LONG", message: `Tối đa ${INVOICE_LIMITS.email} ký tự.` };
  else if (!EMAIL_PATTERN.test(email)) errors.email = { code: "INVALID_EMAIL", message: "Email không hợp lệ." };
  else {
    const domain = email.split("@")[1];
    const suggestion = COMMON_EMAIL_TYPOS[domain];
    if (suggestion) {
      errors.email = {
        code: "EMAIL_TYPO",
        message: `Email có thể bị gõ sai. Ý bạn là ${email.split("@")[0]}@${suggestion}?`,
      };
    }
  }

  const company = text(raw.company);
  if (company.length > INVOICE_LIMITS.company)
    errors.company = { code: "TOO_LONG", message: `Tối đa ${INVOICE_LIMITS.company} ký tự.` };

  if (Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, value: { fullName, idNumber, address, phone: phone!, taxCode, email, company } };
}

/** Digits-only form the lookup provider accepts (10 digits, or 13 with the branch suffix), else null. */
export function normalizeCompanyTaxCode(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const compact = value.replace(/\s/g, "");
  if (/^\d{10}$/.test(compact)) return compact;
  if (/^\d{10}-\d{3}$/.test(compact)) return compact.replace("-", "");
  if (/^\d{13}$/.test(compact)) return compact;
  return null;
}

export function isCompanyTaxCode(value: unknown): boolean {
  return normalizeCompanyTaxCode(value) !== null;
}

export type TaxLookupResult =
  | {
      found: true;
      /** 10 or 13 digits, as sent to the provider. */
      taxCode: string;
      company: string;
      address: string;
      status: string | null;
      source: "cache" | "provider";
    }
  | {
      found: false;
      taxCode: string;
      reason: "invalid" | "not_configured" | "not_found" | "unavailable";
    };

export type CompanyLookup = { company: string; address: string; status: string | null };

/** Extracts the suggestion fields from a doanhnghiep.vn company payload, clamped to the form limits. */
export function parseCompanyPayload(payload: unknown): CompanyLookup | null {
  if (typeof payload !== "object" || payload === null) return null;
  const raw = payload as Record<string, unknown>;
  const company = text(raw.name_vi ?? raw.name);
  const address = text(raw.address_full ?? raw.address);
  if (!company) return null;
  const status = typeof raw.status === "string" && raw.status.trim() ? raw.status.trim().toLowerCase() : null;
  return {
    company: company.slice(0, INVOICE_LIMITS.company),
    address: address.slice(0, INVOICE_LIMITS.address),
    status,
  };
}

/** Vietnamese label for a provider company status; null when the company is active. */
export function taxLookupStatusLabel(status: string | null | undefined): string | null {
  if (!status || status === "active") return null;
  if (status === "suspended") return "Công ty đang tạm ngừng hoạt động — vui lòng kiểm tra lại trước khi xuất hóa đơn.";
  if (status === "dissolved") return "Công ty đã giải thể — không thể xuất hóa đơn theo mã số thuế này.";
  return `Trạng thái công ty: ${status}. Vui lòng kiểm tra lại trước khi xuất hóa đơn.`;
}
