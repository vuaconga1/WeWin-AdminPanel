/**
 * Public "Xuất hóa đơn các khóa học tại WeWIN" form.
 * Course context plus billing fields. Shared by the form and the API.
 */
import {
  validateInvoice,
  type InvoiceErrorCode,
  type InvoiceField,
  type InvoiceFieldError,
  type InvoiceInfo,
} from "@/lib/invoice/invoice";

export const INVOICE_NAME_LIMIT = 200 as const;
export const STUDENT_NAME_LIMIT = 100 as const;
export const CLASS_NAME_LIMIT = 100 as const;
export const BRANCH_LIMIT = 100 as const;
export const INVOICE_CONTENT_LIMIT = 500 as const;

export type CourseField = "studentName" | "className" | "branch" | "invoiceContent";
export type RegistrationField = InvoiceField | "invoiceName" | CourseField;
export type RegistrationFieldError = { code: InvoiceErrorCode; message: string };
export type RegistrationErrors = Partial<Record<RegistrationField, RegistrationFieldError>>;

export type RegistrationInfo = {
  invoiceName: string;
  studentName: string;
  className: string;
  branch: string;
  invoiceContent: string;
  billing: InvoiceInfo;
};

export type RegistrationResult = { ok: true; value: RegistrationInfo } | { ok: false; errors: RegistrationErrors };

export const COURSE_LABELS: Record<CourseField, string> = {
  studentName: "Tên học viên",
  className: "Lớp học",
  branch: "Chi nhánh",
  invoiceContent: "Nội dung cần xuất hóa đơn",
};

function text(value: unknown): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
}

function required(): InvoiceFieldError {
  return { code: "REQUIRED", message: "Vui lòng nhập thông tin này." };
}

export function validateRegistration(input: unknown): RegistrationResult {
  const raw = (typeof input === "object" && input !== null ? input : {}) as Record<string, unknown>;
  const errors: RegistrationErrors = {};

  const invoiceName = text(raw.invoiceName);
  if (invoiceName.length > INVOICE_NAME_LIMIT) {
    errors.invoiceName = { code: "TOO_LONG", message: `Tối đa ${INVOICE_NAME_LIMIT} ký tự.` };
  }

  const studentName = text(raw.studentName);
  if (!studentName) errors.studentName = required();
  else if (studentName.length > STUDENT_NAME_LIMIT)
    errors.studentName = { code: "TOO_LONG", message: `Tối đa ${STUDENT_NAME_LIMIT} ký tự.` };

  const className = text(raw.className);
  if (!className) errors.className = required();
  else if (className.length > CLASS_NAME_LIMIT)
    errors.className = { code: "TOO_LONG", message: `Tối đa ${CLASS_NAME_LIMIT} ký tự.` };

  const branch = text(raw.branch);
  if (!branch) errors.branch = required();
  else if (branch.length > BRANCH_LIMIT)
    errors.branch = { code: "TOO_LONG", message: `Tối đa ${BRANCH_LIMIT} ký tự.` };

  const invoiceContent = text(raw.invoiceContent);
  if (!invoiceContent) errors.invoiceContent = required();
  else if (invoiceContent.length > INVOICE_CONTENT_LIMIT)
    errors.invoiceContent = { code: "TOO_LONG", message: `Tối đa ${INVOICE_CONTENT_LIMIT} ký tự.` };

  const billing = validateInvoice(raw);
  if (!billing.ok) Object.assign(errors, billing.errors);

  if (Object.keys(errors).length || !billing.ok) return { ok: false, errors };
  return {
    ok: true,
    value: { invoiceName, studentName, className, branch, invoiceContent, billing: billing.value },
  };
}
