"use client";

import { useEffect, useRef, useState } from "react";
import {
  INVOICE_LABELS,
  INVOICE_LIMITS,
  isCompanyTaxCode,
  taxLookupStatusLabel,
  type InvoiceField,
  type TaxLookupResult,
} from "@/lib/invoice/invoice";
import {
  BRANCH_LIMIT,
  CLASS_NAME_LIMIT,
  COURSE_LABELS,
  INVOICE_CONTENT_LIMIT,
  INVOICE_NAME_LIMIT,
  STUDENT_NAME_LIMIT,
  validateRegistration,
  type CourseField,
  type RegistrationErrors,
  type RegistrationField,
} from "@/lib/invoice/registration";

type Values = Record<InvoiceField, string> &
  Record<CourseField, string> & {
    invoiceName: string;
  };

const EMPTY: Values = {
  invoiceName: "",
  studentName: "",
  className: "",
  branch: "",
  invoiceContent: "",
  fullName: "",
  idNumber: "",
  taxCode: "",
  company: "",
  address: "",
  phone: "",
  email: "",
};

type Question = {
  name: InvoiceField;
  help?: string;
  placeholder: string;
  autoComplete?: string;
  inputMode?: "numeric" | "tel" | "email" | "text";
  type?: string;
  maxLength: number;
  optional?: boolean;
  /** Exactly one of idNumber / taxCode — no solo asterisk. */
  oneOfPair?: boolean;
  long?: boolean;
};

const QUESTIONS: Question[] = [
  { name: "fullName", placeholder: "Câu trả lời của bạn", autoComplete: "name", maxLength: INVOICE_LIMITS.fullName },
  {
    name: "idNumber",
    help: "Cá nhân: nhập CCCD. Chỉ cần một trong hai — CCCD hoặc Mã số thuế (không nhập cả hai).",
    placeholder: "Câu trả lời của bạn (12 chữ số)",
    inputMode: "numeric",
    maxLength: 12,
    oneOfPair: true,
  },
  {
    name: "taxCode",
    help: "Công ty: nhập mã số thuế (10 số hoặc 10 số-3 số chi nhánh). Chỉ cần một trong hai — CCCD hoặc Mã số thuế; hệ thống tự điền tên công ty và địa chỉ.",
    placeholder: "Câu trả lời của bạn",
    inputMode: "numeric",
    maxLength: 14,
    oneOfPair: true,
  },
  { name: "company", placeholder: "Câu trả lời của bạn", maxLength: INVOICE_LIMITS.company, optional: true },
  {
    name: "address",
    help: "Số nhà, đường, phường/xã, tỉnh/thành",
    placeholder: "Câu trả lời của bạn",
    autoComplete: "street-address",
    maxLength: INVOICE_LIMITS.address,
    long: true,
  },
  {
    name: "phone",
    placeholder: "Câu trả lời của bạn (ví dụ 0901234567)",
    type: "tel",
    inputMode: "tel",
    autoComplete: "tel",
    maxLength: 20,
  },
  {
    name: "email",
    help: "Email nhận hóa đơn",
    placeholder: "Câu trả lời của bạn",
    type: "email",
    inputMode: "email",
    autoComplete: "email",
    maxLength: INVOICE_LIMITS.email,
  },
];

type CourseQuestion = {
  name: CourseField;
  help?: string;
  placeholder: string;
  maxLength: number;
  long?: boolean;
};

const COURSE_QUESTIONS: CourseQuestion[] = [
  { name: "studentName", placeholder: "Câu trả lời của bạn", maxLength: STUDENT_NAME_LIMIT },
  { name: "className", placeholder: "Câu trả lời của bạn", maxLength: CLASS_NAME_LIMIT },
  { name: "branch", placeholder: "Câu trả lời của bạn", maxLength: BRANCH_LIMIT },
  {
    name: "invoiceContent",
    help: "Mô tả khoản cần xuất hóa đơn (học phí, khóa học, …)",
    placeholder: "Câu trả lời của bạn",
    maxLength: INVOICE_CONTENT_LIMIT,
    long: true,
  },
];

type LookupState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "found"; result: Extract<TaxLookupResult, { found: true }> }
  | { status: "miss"; reason: Extract<TaxLookupResult, { found: false }>["reason"] };

function Card({ children, invalid }: { children: React.ReactNode; invalid?: boolean }) {
  return (
    <div
      className={`rounded-lg border bg-wewin-white px-6 py-5 ${invalid ? "border-rose-600" : "border-wewin-border"}`}
    >
      {children}
    </div>
  );
}

async function readError(res: Response): Promise<{ message: string; fields?: RegistrationErrors }> {
  try {
    const data = (await res.json()) as { error?: unknown; fields?: unknown };
    return {
      message: typeof data.error === "string" ? data.error : "Yêu cầu thất bại.",
      fields:
        data.fields && typeof data.fields === "object" ? (data.fields as RegistrationErrors) : undefined,
    };
  } catch {
    return { message: "Không kết nối được máy chủ." };
  }
}

export function RegisterForm() {
  const [values, setValues] = useState<Values>(EMPTY);
  const [errors, setErrors] = useState<RegistrationErrors>({});
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);
  const [done, setDone] = useState(false);
  const [lookup, setLookup] = useState<LookupState>({ status: "idle" });
  const [website, setWebsite] = useState(""); // honeypot
  const autoFilled = useRef<{ company: string; address: string } | null>(null);
  const taxCode = values.taxCode;

  // Company tax code -> suggest company name + address (only fills empty / previously auto-filled fields).
  useEffect(() => {
    if (!taxCode || !isCompanyTaxCode(taxCode)) {
      setLookup({ status: "idle" });
      return;
    }
    const controller = new AbortController();
    setLookup({ status: "loading" });
    const timer = setTimeout(() => {
      fetch(`/api/public/tax-lookup?taxCode=${encodeURIComponent(taxCode)}`, {
        signal: controller.signal,
        cache: "no-store",
      })
        .then(async (res) => {
          if (controller.signal.aborted) return;
          if (!res.ok) {
            setLookup({ status: "miss", reason: "unavailable" });
            return;
          }
          const body = (await res.json()) as TaxLookupResult;
          if (!body.found) {
            setLookup(body.reason === "not_configured" ? { status: "idle" } : { status: "miss", reason: body.reason });
            return;
          }
          const prev = autoFilled.current;
          autoFilled.current = { company: body.company, address: body.address };
          setValues((v) => ({
            ...v,
            company: !v.company || v.company === prev?.company ? body.company : v.company,
            address: !v.address || v.address === prev?.address ? body.address : v.address,
          }));
          setLookup({ status: "found", result: body });
        })
        .catch(() => {
          if (!controller.signal.aborted) setLookup({ status: "miss", reason: "unavailable" });
        });
    }, 700);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [taxCode]);

  function change(name: RegistrationField, value: string) {
    setValues((v) => {
      const next = { ...v, [name]: value };
      // CCCD and tax code are mutually exclusive — clear the other when one is typed.
      if (name === "idNumber" && value.trim()) next.taxCode = "";
      if (name === "taxCode" && value.trim()) next.idNumber = "";
      return next;
    });
    setErrors((e) => {
      const next = { ...e, [name]: undefined };
      if (name === "idNumber") next.taxCode = undefined;
      if (name === "taxCode") next.idNumber = undefined;
      return next;
    });
    setMessage("");
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (sending) return;
    const result = validateRegistration(values);
    if (!result.ok) {
      setErrors(result.errors);
      setMessage("Vui lòng kiểm tra lại các trường được đánh dấu.");
      const first = Object.keys(result.errors)[0];
      document.getElementById(`reg-${first}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    setSending(true);
    setErrors({});
    setMessage("");
    try {
      const res = await fetch("/api/public/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...values, website }),
      });
      if (!res.ok) {
        const err = await readError(res);
        if (err.fields) setErrors(err.fields);
        setMessage(err.message);
        return;
      }
      setDone(true);
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch {
      setMessage("Không kết nối được máy chủ.");
    } finally {
      setSending(false);
    }
  }

  function reset() {
    setValues(EMPTY);
    setErrors({});
    setMessage("");
    setLookup({ status: "idle" });
    autoFilled.current = null;
  }

  if (done) {
    return (
      <Card>
        <h2 className="mb-2 text-xl font-semibold text-wewin-navy">Đã ghi nhận thông tin xuất hóa đơn</h2>
        <p className="mb-4 text-sm leading-6 text-zinc-800">
          Cảm ơn bạn. WeWIN sẽ liên hệ qua số điện thoại hoặc email bạn đã cung cấp để xuất hóa đơn và gửi đến bạn.
        </p>
        <button
          type="button"
          className="text-sm font-medium text-wewin-navy hover:underline"
          onClick={() => {
            reset();
            setDone(false);
          }}
        >
          Gửi phản hồi khác
        </button>
      </Card>
    );
  }

  const inputBase =
    "w-full border-0 border-b bg-transparent px-0 py-2 text-sm text-zinc-900 outline-none transition placeholder:text-zinc-400 disabled:opacity-60";

  return (
    <form noValidate onSubmit={submit} className="grid gap-3">
      <Card invalid={Boolean(errors.invoiceName)}>
        <div className="min-w-0">
          <label htmlFor="reg-invoiceName" className="block text-base text-zinc-900">
            Tên hóa đơn
          </label>
          <p className="mt-1 text-xs text-zinc-500">Không bắt buộc</p>
          <div className="mt-4 min-w-0 sm:max-w-[70%]">
            <input
              id="reg-invoiceName"
              name="invoiceName"
              type="text"
              maxLength={INVOICE_NAME_LIMIT}
              disabled={sending}
              value={values.invoiceName}
              placeholder="Câu trả lời của bạn"
              aria-invalid={errors.invoiceName ? true : undefined}
              aria-describedby={errors.invoiceName ? "reg-invoiceName-error" : undefined}
              onChange={(e) => change("invoiceName", e.target.value)}
              className={`${inputBase} ${
                errors.invoiceName
                  ? "border-rose-600"
                  : "border-wewin-border focus:border-b-2 focus:border-wewin-navy"
              }`}
            />
          </div>
          {errors.invoiceName && (
            <p id="reg-invoiceName-error" role="alert" className="mt-2 flex items-center gap-1.5 text-xs text-rose-700">
              <span aria-hidden="true">ⓘ</span> {errors.invoiceName.message}
            </p>
          )}
        </div>
      </Card>

      {COURSE_QUESTIONS.map((q) => {
        const error = errors[q.name];
        const id = `reg-${q.name}`;
        const common = {
          id,
          name: q.name,
          maxLength: q.maxLength,
          disabled: sending,
          value: values[q.name],
          placeholder: q.placeholder,
          "aria-invalid": error ? true : undefined,
          "aria-describedby": error ? `${id}-error` : undefined,
          onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => change(q.name, e.target.value),
          className: `${inputBase} ${error ? "border-rose-600" : "border-wewin-border focus:border-b-2 focus:border-wewin-navy"}`,
        };
        return (
          <Card key={q.name} invalid={Boolean(error)}>
            <label htmlFor={id} className="block text-base text-zinc-900">
              {COURSE_LABELS[q.name]}
              <span className="text-rose-700"> *</span>
            </label>
            {q.help && <p className="mt-1 text-xs text-zinc-500">{q.help}</p>}
            <div className="mt-4 min-w-0 sm:max-w-[70%]">
              {q.long ? (
                <textarea {...common} rows={3} className={`${common.className} resize-none`} />
              ) : (
                <input {...common} type="text" />
              )}
            </div>
            {error && (
              <p id={`${id}-error`} role="alert" className="mt-2 flex items-center gap-1.5 text-xs text-rose-700">
                <span aria-hidden="true">ⓘ</span> {error.message}
              </p>
            )}
          </Card>
        );
      })}

      {QUESTIONS.map((q) => {
        const error = errors[q.name];
        const id = `reg-${q.name}`;
        const common = {
          id,
          name: q.name,
          maxLength: q.maxLength,
          disabled: sending,
          value: values[q.name],
          placeholder: q.placeholder,
          "aria-invalid": error ? true : undefined,
          "aria-describedby": error ? `${id}-error` : undefined,
          onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => change(q.name, e.target.value),
          className: `${inputBase} ${error ? "border-rose-600" : "border-wewin-border focus:border-b-2 focus:border-wewin-navy"}`,
        };
        return (
          <Card key={q.name} invalid={Boolean(error)}>
            <label htmlFor={id} className="block text-base text-zinc-900">
              {INVOICE_LABELS[q.name]}
              {q.oneOfPair ? (
                <span className="text-zinc-500"> (chọn 1 trong 2)</span>
              ) : !q.optional ? (
                <span className="text-rose-700"> *</span>
              ) : null}
            </label>
            {q.help && <p className="mt-1 text-xs text-zinc-500">{q.help}</p>}
            <div className="mt-4 min-w-0 sm:max-w-[70%]">
              {q.long ? (
                <textarea {...common} rows={2} autoComplete={q.autoComplete} className={`${common.className} resize-none`} />
              ) : (
                <input {...common} type={q.type ?? "text"} inputMode={q.inputMode} autoComplete={q.autoComplete} />
              )}
            </div>
            {error && (
              <p id={`${id}-error`} role="alert" className="mt-2 flex items-center gap-1.5 text-xs text-rose-700">
                <span aria-hidden="true">ⓘ</span> {error.message}
              </p>
            )}
            {q.name === "taxCode" && lookup.status === "loading" && (
              <p className="mt-2 text-xs text-zinc-500">Đang tra cứu thông tin công ty theo mã số thuế…</p>
            )}
            {q.name === "taxCode" && lookup.status === "found" && (
              <p className={`mt-2 text-xs ${taxLookupStatusLabel(lookup.result.status) ? "text-amber-800" : "text-emerald-800"}`}>
                {taxLookupStatusLabel(lookup.result.status) ??
                  "Đã điền tên công ty và địa chỉ từ dữ liệu tra cứu. Bạn có thể sửa lại nếu cần."}
              </p>
            )}
            {q.name === "taxCode" && lookup.status === "miss" && (
              <p className="mt-2 text-xs text-zinc-500">
                {lookup.reason === "not_found"
                  ? "Không tìm thấy công ty với mã số thuế này. Vui lòng nhập tên công ty và địa chỉ thủ công."
                  : "Chưa tra được thông tin công ty. Vui lòng nhập tên công ty và địa chỉ thủ công."}
              </p>
            )}
          </Card>
        );
      })}

      {/* Honeypot: hidden from people and assistive tech; bots tend to fill it. */}
      <div aria-hidden="true" className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
        <label>
          Website
          <input type="text" tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} />
        </label>
      </div>

      {message && (
        <p role="alert" className="text-sm text-rose-700">
          {message}
        </p>
      )}
      <div className="flex items-center justify-between pb-2">
        <button
          type="submit"
          disabled={sending}
          className="rounded bg-wewin-navy px-6 py-2 text-sm font-medium text-white shadow-sm transition hover:bg-wewin-navy-hover disabled:cursor-not-allowed disabled:opacity-60"
        >
          {sending ? "Đang gửi…" : "Gửi"}
        </button>
        <button
          type="button"
          disabled={sending}
          onClick={reset}
          className="rounded px-3 py-2 text-sm font-medium text-wewin-navy hover:bg-wewin-accent-blue-bg disabled:opacity-60"
        >
          Xóa hết câu trả lời
        </button>
      </div>
    </form>
  );
}
