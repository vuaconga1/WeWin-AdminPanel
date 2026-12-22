import "server-only";
import { loadViewer } from "@/lib/admin-users/page-permissions";
import { canWrite } from "@/lib/page-access";
import { createHash, randomBytes } from "node:crypto";
import { prisma } from "@/lib/db";
import {
  getZaloAppSecret,
  getZaloServerConfig,
} from "@/lib/zalo/config";
import { decryptSecret, encryptSecret } from "@/lib/zalo/crypto";

const TOKEN_URL = "https://oauth.zaloapp.com/v4/oa/access_token";
const PERMISSION_URL = "https://oauth.zaloapp.com/v4/oa/permission";
const STATE_TTL_MS = 10 * 60 * 1000;

function adminOrigin(): string {
  return (
    process.env.NEXT_PUBLIC_ADMIN_ORIGIN?.replace(/\/$/, "") ||
    "https://admin.wewin.edu.vn"
  );
}

export function zaloOAuthCallbackUrl(): string {
  return `${adminOrigin()}/api/zalo/oauth/callback`;
}

export function zaloWebhookUrl(): string {
  return `${adminOrigin()}/api/webhooks/zalo`;
}

/** PKCE code_verifier: 43 chars, A-Z a-z 0-9 */
export function createCodeVerifier(): string {
  const alphabet =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  const bytes = randomBytes(43);
  let out = "";
  for (let i = 0; i < 43; i++) out += alphabet[bytes[i]! % alphabet.length];
  return out;
}

export function createCodeChallenge(verifier: string): string {
  return createHash("sha256").update(verifier, "ascii").digest("base64url");
}

export function createOAuthState(): string {
  return randomBytes(24).toString("hex");
}

export async function beginOAuth(createdById?: string | null): Promise<{
  url: string;
  state: string;
}> {
  const cfg = getZaloServerConfig();
  const secret = getZaloAppSecret();
  if (!cfg.configured || !secret) {
    throw new Error("ZALO_NOT_CONFIGURED");
  }

  const state = createOAuthState();
  const codeVerifier = createCodeVerifier();
  const codeChallenge = createCodeChallenge(codeVerifier);
  const expiresAt = new Date(Date.now() + STATE_TTL_MS);

  await prisma.zaloOAuthState.deleteMany({
    where: { expiresAt: { lt: new Date() } },
  });
  await prisma.zaloOAuthState.create({
    data: {
      state,
      codeVerifier,
      createdById: createdById || null,
      expiresAt,
    },
  });

  const url = new URL(PERMISSION_URL);
  url.searchParams.set("app_id", cfg.appId);
  url.searchParams.set("redirect_uri", zaloOAuthCallbackUrl());
  url.searchParams.set("code_challenge", codeChallenge);
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("state", state);

  return { url: url.toString(), state };
}

type TokenResponse = {
  access_token?: string;
  refresh_token?: string;
  expires_in?: string | number;
  error?: number | string;
  error_name?: string;
  error_description?: string;
};

async function exchangeForm(
  body: URLSearchParams,
): Promise<TokenResponse> {
  const secret = getZaloAppSecret();
  if (!secret) throw new Error("ZALO_NOT_CONFIGURED");

  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      secret_key: secret,
    },
    body,
    signal: AbortSignal.timeout(15_000),
    cache: "no-store",
  });
  const json = (await res.json().catch(() => null)) as TokenResponse | null;
  if (!json) throw new Error("ZALO_TOKEN_BAD_RESPONSE");
  return json;
}

export async function completeOAuth(params: {
  code: string;
  state: string;
  oaIdFromQuery?: string | null;
}): Promise<{ oaId: string }> {
  const cfg = getZaloServerConfig();
  const row = await prisma.zaloOAuthState.findUnique({
    where: { state: params.state },
  });
  if (!row || row.expiresAt.getTime() < Date.now()) {
    throw new Error("ZALO_OAUTH_STATE_INVALID");
  }

  const actor = row.createdById && await loadViewer(row.createdById);
  if (!actor || !canWrite(actor, "zalo.oa", "update")) throw new Error("ZALO_OAUTH_STATE_INVALID");

  const body = new URLSearchParams({
    code: params.code,
    app_id: cfg.appId,
    grant_type: "authorization_code",
    code_verifier: row.codeVerifier,
  });
  const token = await exchangeForm(body);
  if (!token.access_token || !token.refresh_token) {
    throw new Error(
      token.error_name || token.error_description || "ZALO_TOKEN_EXCHANGE_FAILED",
    );
  }

  const expiresIn = Number(token.expires_in || 25 * 60 * 60);
  const oaId = (params.oaIdFromQuery || cfg.oaId || "").trim();
  if (!oaId) throw new Error("ZALO_OA_ID_MISSING");

  await prisma.$transaction([
    prisma.zaloOAuthState.delete({ where: { state: params.state } }),
    prisma.zaloOaCredential.upsert({
      where: { id: "shared" },
      create: {
        id: "shared",
        oaId,
        accessTokenEncrypted: encryptSecret(token.access_token),
        refreshTokenEncrypted: encryptSecret(token.refresh_token),
        accessTokenExpiresAt: new Date(Date.now() + expiresIn * 1000),
      },
      update: {
        oaId,
        accessTokenEncrypted: encryptSecret(token.access_token),
        refreshTokenEncrypted: encryptSecret(token.refresh_token),
        accessTokenExpiresAt: new Date(Date.now() + expiresIn * 1000),
      },
    }),
  ]);

  return { oaId };
}

export async function hasStoredOAuthTokens(): Promise<boolean> {
  const row = await prisma.zaloOaCredential.findUnique({
    where: { id: "shared" },
    select: { accessTokenEncrypted: true },
  });
  if (!row) return false;
  try {
    decryptSecret(row.accessTokenEncrypted);
    return true;
  } catch {
    // SESSION_SECRET mismatch / corrupt ciphertext — treat as unauthorized.
    return false;
  }
}

export async function getStoredAccessToken(): Promise<string | null> {
  const row = await prisma.zaloOaCredential.findUnique({
    where: { id: "shared" },
  });
  if (!row) return null;
  try {
    return decryptSecret(row.accessTokenEncrypted);
  } catch {
    return null;
  }
}

const ACCESS_TOKEN_SKEW_MS = 5 * 60 * 1000;

/**
 * Local/dev must not refresh OA tokens copied from production.
 * Zalo rotates the refresh token, which would disconnect the live VPS OA.
 */
function allowOaTokenRefresh(): boolean {
  if (process.env.NODE_ENV !== "production") return false;
  try {
    const url = new URL(process.env.DATABASE_URL || "");
    if (url.port === "5433") return false;
  } catch {
    return false;
  }
  return true;
}

/** Return a usable OA access token, refreshing when near expiry. */
export async function getValidAccessToken(): Promise<string | null> {
  const row = await prisma.zaloOaCredential.findUnique({
    where: { id: "shared" },
  });
  if (!row) return null;

  try {
    if (
      !allowOaTokenRefresh() ||
      row.accessTokenExpiresAt.getTime() > Date.now() + ACCESS_TOKEN_SKEW_MS
    ) {
      return decryptSecret(row.accessTokenEncrypted);
    }

    const refreshToken = decryptSecret(row.refreshTokenEncrypted);
    const cfg = getZaloServerConfig();
    const body = new URLSearchParams({
      refresh_token: refreshToken,
      app_id: cfg.appId,
      grant_type: "refresh_token",
    });
    const token = await exchangeForm(body);
    if (!token.access_token || !token.refresh_token) {
      return decryptSecret(row.accessTokenEncrypted);
    }

    const expiresIn = Number(token.expires_in || 25 * 60 * 60);
    await prisma.zaloOaCredential.update({
      where: { id: "shared" },
      data: {
        accessTokenEncrypted: encryptSecret(token.access_token),
        refreshTokenEncrypted: encryptSecret(token.refresh_token),
        accessTokenExpiresAt: new Date(Date.now() + expiresIn * 1000),
      },
    });
    return token.access_token;
  } catch {
    return null;
  }
}
