import type { Metadata } from "next";
import { RegisterForm } from "@/components/invoice/register-form";

export const metadata: Metadata = {
  title: "Xuất hóa đơn các khóa học tại WeWIN",
  description:
    "Xuất hóa đơn các khóa học tại WeWIN: điền thông tin xuất hóa đơn bên dưới, WeWIN sẽ liên hệ để xuất hóa đơn và gửi đến bạn.",
};

/** Public invoice-request page (no login). Linked from wewin.edu.vn. */
export default function InvoicePage() {
  return (
    <main className="min-h-screen px-3 py-6 sm:py-10">
      <div className="mx-auto w-full max-w-[640px]">
        <div className="mb-3 overflow-hidden rounded-lg border border-wewin-border bg-wewin-white">
          <div className="h-2.5 bg-wewin-navy" />
          <div className="px-6 pb-6 pt-5">
            <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-wewin-gold">
              WeWIN Education
            </p>
            <h1 className="mt-2 text-[28px] leading-tight font-semibold text-wewin-navy sm:text-[32px]">
              Xuất hóa đơn các khóa học tại WeWIN
            </h1>
            <p className="mt-3 text-sm leading-6 text-zinc-800">
              Điền thông tin xuất hóa đơn bên dưới, WeWIN sẽ liên hệ để xuất hóa đơn và gửi đến bạn.
            </p>
            <p className="mt-3 border-t border-wewin-border pt-3 text-xs text-rose-700">
              * Biểu thị câu hỏi bắt buộc
            </p>
          </div>
        </div>
        <RegisterForm />
        <p className="mt-6 text-center text-xs text-zinc-500">WeWIN Education · backoffice@wewin.edu.vn</p>
      </div>
    </main>
  );
}
