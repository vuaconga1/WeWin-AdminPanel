import { Suspense } from "react";
import { LoginForm } from "@/components/login-form";
import { PanelLoadingFallback } from "@/components/loading-fallback";

export default function LoginPage() {
  return (
    <div className="mx-auto flex min-h-screen max-w-lg flex-col justify-center px-4">
      <Suspense fallback={<PanelLoadingFallback />}>
        <LoginForm />
      </Suspense>
    </div>
  );
}
