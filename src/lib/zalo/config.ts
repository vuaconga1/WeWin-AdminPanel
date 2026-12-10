import "server-only";
import type { ZaloPublicConfig } from "@/lib/zalo/types";

export type { ZaloPublicConfig };

/**
 * Zalo OA app credentials — server only.
 * One Official Account is shared by NTL + XVNT.
 */
export type ZaloServerConfig = ZaloPublicConfig;

function read(name: string): string {
  return (process.env[name] || "").trim();
}

export function getZaloEnvConfig(): Omit<
  ZaloPublicConfig,
  "authorized" | "oauthStartPath" | "oauthCallbackUrl" | "webhookUrl"
> {
  const appId = read("ZALO_APP_ID");
  const oaId = read("ZALO_OA_ID");
  const secret = read("ZALO_APP_SECRET");
  return {
    appId,
    oaId,
    hasSecret: secret.length > 0,
    configured: appId.length > 0 && oaId.length > 0 && secret.length > 0,
  };
}

export function getZaloServerConfig(): ZaloServerConfig {
  return {
    ...getZaloEnvConfig(),
    authorized: false,
    oauthStartPath: "/api/zalo/oauth/start",
    oauthCallbackUrl: "",
    webhookUrl: "",
  };
}

/** App secret for OAuth / API calls — never log or return to client. */
export function getZaloAppSecret(): string | null {
  const secret = read("ZALO_APP_SECRET");
  return secret.length > 0 ? secret : null;
}
