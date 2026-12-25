import { Suspense } from "react";
import { LoginForm } from "@/components/login-form";

export default function LoginPage() {
  return (
    <main className="flex min-h-screen w-full items-center justify-center px-4 py-10">
      <div className="w-full max-w-[440px] overflow-hidden rounded-2xl bg-white shadow-[0_20px_50px_-12px_rgba(13,27,62,0.22)] ring-1 ring-black/5">
        <Suspense
          fallback={
            <>
              <div className="flex items-center justify-center bg-[#0E2B6F] px-6 py-5">
                <img
                  src="/wewin-logo.png"
                  alt="WeWIN Education"
                  className="h-9 w-auto select-none object-contain"
                  draggable={false}
                />
              </div>
              <div className="px-7 py-12 text-center text-sm text-zinc-500">
                Đang tải…
              </div>
            </>
          }
        >
          <LoginForm />
        </Suspense>
      </div>
    </main>
  );
}
