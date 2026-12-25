"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Eye, EyeOff, Globe, Loader2 } from "lucide-react";
import {
  defaultHomePath,
  isPanelRole,
} from "@/lib/roles";

type Lang = "vi" | "en";

const COPY: Record<
  Lang,
  {
    loading: string;
    heading: string;
    usernameLabel: string;
    usernamePlaceholder: string;
    passwordLabel: string;
    passwordPlaceholder: string;
    showPassword: string;
    hidePassword: string;
    submit: string;
    submitting: string;
    switchLang: string;
    idleMessage: string;
    errors: Record<string, string>;
  }
> = {
  vi: {
    loading: "Đang tải…",
    heading: "Đăng nhập",
    usernameLabel: "Tên đăng nhập",
    usernamePlaceholder: "Email hoặc username",
    passwordLabel: "Mật khẩu",
    passwordPlaceholder: "Nhập mật khẩu",
    showPassword: "Hiện mật khẩu",
    hidePassword: "Ẩn mật khẩu",
    submit: "Đăng nhập",
    submitting: "Đang đăng nhập…",
    switchLang: "Chuyển sang tiếng Anh",
    idleMessage:
      "Phiên đã hết hạn do không có hoạt động trong 10 phút. Vui lòng đăng nhập lại.",
    errors: {
      ADMIN_REQUIRED: "Tài khoản này không có quyền admin.",
      FORBIDDEN_ROLE: "Tài khoản không được phép đăng nhập panel.",
      INVALID_CREDENTIALS: "Email/username hoặc mật khẩu không đúng.",
      INVALID_EMAIL: "Email không hợp lệ.",
      EMAIL_TYPO_GMAIL: "Email có vẻ sai (gợi ý: gmail.com).",
      INVALID_USERNAME: "Username không hợp lệ.",
      INVALID_INPUT: "Thông tin đăng nhập không hợp lệ.",
      FETCH_FAILED: "Không kết nối được máy chủ. Thử lại.",
      LOGIN_FAILED: "Đăng nhập thất bại.",
    },
  },
  en: {
    loading: "Loading…",
    heading: "Sign in",
    usernameLabel: "Username",
    usernamePlaceholder: "Email or username",
    passwordLabel: "Password",
    passwordPlaceholder: "Enter password",
    showPassword: "Show password",
    hidePassword: "Hide password",
    submit: "Sign in",
    submitting: "Signing in…",
    switchLang: "Switch to Vietnamese",
    idleMessage:
      "Your session expired after 10 minutes of inactivity. Please sign in again.",
    errors: {
      ADMIN_REQUIRED: "This account does not have admin access.",
      FORBIDDEN_ROLE: "This account is not allowed to sign in to the panel.",
      INVALID_CREDENTIALS: "Incorrect email/username or password.",
      INVALID_EMAIL: "Invalid email address.",
      EMAIL_TYPO_GMAIL: "Email looks mistyped (did you mean gmail.com?).",
      INVALID_USERNAME: "Invalid username.",
      INVALID_INPUT: "Invalid sign-in details.",
      FETCH_FAILED: "Unable to reach the server. Please try again.",
      LOGIN_FAILED: "Sign in failed.",
    },
  },
};

function resolvePostLoginPath(
  role: string | null | undefined,
  nextPath: string,
): string {
  // Page guards resolve current grants after login; only the default landing uses role.
  return nextPath === "/" ? defaultHomePath(role) : nextPath;
}

export function LoginForm() {
  const router = useRouter();
  const search = useSearchParams();
  const nextPath = useMemo(() => {
    const raw = search.get("next")?.trim() || "/";
    return raw.startsWith("/") && !raw.startsWith("//") ? raw : "/";
  }, [search]);

  const [lang, setLang] = useState<Lang>("vi");
  const t = COPY[lang];
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [errorCode, setErrorCode] = useState<string | null>(() => {
    if (search.get("reason") === "idle") return "__IDLE__";
    return search.get("error");
  });
  const [loading, setLoading] = useState(false);
  const [checking, setChecking] = useState(true);

  const error =
    errorCode === "__IDLE__"
      ? t.idleMessage
      : errorCode
        ? t.errors[errorCode] || errorCode
        : null;

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch("/api/session", { cache: "no-store" });
        const body = (await res.json().catch(() => null)) as {
          user?: { role?: string } | null;
        } | null;
        if (cancelled) return;
        if (isPanelRole(body?.user?.role)) {
          router.replace(resolvePostLoginPath(body?.user?.role, nextPath));
          return;
        }
      } catch {
        // stay on form
      } finally {
        if (!cancelled) setChecking(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [nextPath, router]);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErrorCode(null);
    setLoading(true);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      const data = (await res.json()) as { code?: string; error?: string };
      if (!res.ok) {
        setErrorCode(data.code || data.error || "LOGIN_FAILED");
        return;
      }
      const role = (data as { user?: { role?: string } }).user?.role;
      const dest = resolvePostLoginPath(role, nextPath);
      try {
        sessionStorage.setItem("wewin_show_task_notify", "1");
      } catch {
        /* ignore */
      }
      router.replace(dest);
      router.refresh();
    } catch {
      setErrorCode("FETCH_FAILED");
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      <div className="relative flex items-center justify-center bg-[#0E2B6F] px-6 py-5">
        <img
          src="/wewin-logo.png"
          alt="WeWIN Education"
          className="h-9 w-auto select-none object-contain"
          draggable={false}
        />
        <button
          type="button"
          onClick={() => setLang((prev) => (prev === "vi" ? "en" : "vi"))}
          aria-label={t.switchLang}
          title={t.switchLang}
          className="absolute right-4 top-1/2 flex -translate-y-1/2 flex-col items-center justify-center rounded-lg bg-white/15 px-2.5 py-1.5 text-[10px] font-bold leading-tight text-white transition hover:bg-white/25"
        >
          <Globe className="mb-0.5 h-3.5 w-3.5" aria-hidden />
          <span>{lang.toUpperCase()}</span>
        </button>
      </div>

      <div className="bg-white px-7 pb-7 pt-6 sm:px-8 sm:pb-8">
        {checking ? (
          <div className="flex items-center justify-center gap-2 py-10 text-sm text-zinc-500">
            <Loader2 className="h-4 w-4 animate-spin text-[#0E2B6F]/60" aria-hidden />
            <span>{t.loading}</span>
          </div>
        ) : (
          <>
            <h1 className="text-center text-xl font-bold text-zinc-900">
              {t.heading}
            </h1>

            <form noValidate onSubmit={onSubmit} className="mt-5 space-y-4">
              <label className="block text-sm">
                <span className="mb-1.5 block font-semibold text-zinc-700">
                  {t.usernameLabel}
                </span>
                <input
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    if (errorCode) setErrorCode(null);
                  }}
                  placeholder={t.usernamePlaceholder}
                  className="w-full rounded-lg border border-zinc-200 bg-white px-3.5 py-2.5 text-sm text-zinc-900 outline-none transition placeholder:text-zinc-400 focus:border-[#0E2B6F] focus:ring-2 focus:ring-[#0E2B6F]/15"
                  autoComplete="username"
                  autoFocus
                />
              </label>

              <label className="block text-sm">
                <span className="mb-1.5 block font-semibold text-zinc-700">
                  {t.passwordLabel}
                </span>
                <div className="relative">
                  <input
                    type={showPassword ? "text" : "password"}
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      if (errorCode) setErrorCode(null);
                    }}
                    placeholder={t.passwordPlaceholder}
                    className="w-full rounded-lg border border-zinc-200 bg-white py-2.5 pl-3.5 pr-10 text-sm text-zinc-900 outline-none transition placeholder:text-zinc-400 focus:border-[#0E2B6F] focus:ring-2 focus:ring-[#0E2B6F]/15"
                    autoComplete="current-password"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? t.hidePassword : t.showPassword}
                    className="absolute right-2 top-1/2 grid h-7 w-7 -translate-y-1/2 place-items-center rounded-md text-zinc-400 transition hover:bg-zinc-100 hover:text-zinc-700"
                  >
                    {showPassword ? (
                      <EyeOff className="h-4 w-4" aria-hidden />
                    ) : (
                      <Eye className="h-4 w-4" aria-hidden />
                    )}
                  </button>
                </div>
              </label>

              {error ? (
                <p
                  role="alert"
                  className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2 text-sm text-rose-800"
                >
                  {error}
                </p>
              ) : null}

              <button
                type="submit"
                disabled={loading}
                className="mt-1 inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#0E2B6F] px-4 py-3 text-sm font-bold text-white transition hover:bg-[#0B2259] disabled:opacity-60"
              >
                {loading ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                    <span>{t.submitting}</span>
                  </>
                ) : (
                  t.submit
                )}
              </button>
            </form>
          </>
        )}
      </div>
    </>
  );
}
