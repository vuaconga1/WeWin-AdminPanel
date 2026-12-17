import { canSee, productKey } from "@/lib/page-access";
import { NextResponse } from "next/server";
import { z } from "zod";
import { PRODUCT_IDS } from "@/lib/products";
import {
  attemptDetailPath,
  getProductEmbedConsumeUrl,
  hubApiKeyOrNull,
  isAttemptSsoProduct,
  mintEmbedSsoToken,
} from "@/lib/embed-sso";
import {
  getSessionUser,
  isPanelRole,
  SessionError,
} from "@/lib/session";

export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "private, no-store" };

const attemptIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .regex(/^[a-zA-Z0-9_-]+$/);

const slugSchema = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .regex(/^[a-zA-Z0-9_-]+$/);

const querySchema = z.object({
  product: z.string().trim().min(1).max(20),
  attempt: attemptIdSchema,
  slug: slugSchema.optional(),
});

/**
 * Attempt deep-link SSO bridge → product attempt detail.
 * Mirrors /api/cambridge-sso (one AdminPanel login, no second login on
 * the product site) but reuses the embed SSO protocol every product
 * already verifies: mint a short-lived ADMIN token and redirect to
 * the product's /api/hub/embed-sso-consume with
 * `next=<server-built detail path>`. Consume sets its native admin
 * cookie, then redirects to `next` (or its admin landing when `next`
 * is unsupported — the cookie still lets later detail links open).
 * Cambridge is excluded: it keeps its own attempt-token bridge.
 */
export async function GET(request: Request) {
  try {
    const user = await getSessionUser();
    if (!user) {
      const here = new URL(request.url);
      const login = new URL("/login", request.url);
      login.searchParams.set("next", `${here.pathname}${here.search}`);
      return NextResponse.redirect(login.toString(), {
        status: 302,
        headers: NO_STORE,
      });
    }
    if (!isPanelRole(user.role) || !PRODUCT_IDS.some(product => isAttemptSsoProduct(product) && canSee(user, productKey(product)))) {
      return NextResponse.json(
        { code: "FORBIDDEN_ROLE" },
        { status: 403, headers: NO_STORE },
      );
    }

    const url = new URL(request.url);
    const parsed = querySchema.safeParse({
      product: url.searchParams.get("product") ?? "",
      attempt: url.searchParams.get("attempt") ?? "",
      slug: url.searchParams.get("slug") ?? undefined,
    });
    if (!parsed.success) {
      return NextResponse.json(
        { code: "INVALID_INPUT" },
        { status: 400, headers: NO_STORE },
      );
    }
    if (!isAttemptSsoProduct(parsed.data.product)) {
      return NextResponse.json(
        { code: "UNSUPPORTED_PRODUCT" },
        { status: 400, headers: NO_STORE },
      );
    }
    if (!canSee(user, productKey(parsed.data.product))) {
      return NextResponse.json({ code: "FORBIDDEN_ROLE" }, { status: 403, headers: NO_STORE });
    }
    const product = parsed.data.product;

    // Never trust a client-supplied destination: rebuild the detail
    // path server-side from validated attempt/slug only.
    const next = attemptDetailPath(
      product,
      parsed.data.attempt,
      parsed.data.slug,
    );
    if (!next) {
      return NextResponse.json(
        { code: "INVALID_INPUT" },
        { status: 400, headers: NO_STORE },
      );
    }

    const consumeBase = getProductEmbedConsumeUrl(product);
    if (!consumeBase) {
      return NextResponse.json(
        { code: "PRODUCT_URL_NOT_CONFIGURED" },
        { status: 503, headers: NO_STORE },
      );
    }

    const key = hubApiKeyOrNull();
    if (!key) {
      return NextResponse.json(
        { code: "HUB_NOT_CONFIGURED" },
        { status: 503, headers: NO_STORE },
      );
    }

    const token = mintEmbedSsoToken(
      {
        product,
        username: user.username,
        email: user.email,
      },
      key,
    );

    const target = new URL(consumeBase);
    target.searchParams.set("token", token);
    target.searchParams.set("product", product);
    target.searchParams.set("next", next);

    return NextResponse.redirect(target.toString(), {
      status: 302,
      headers: NO_STORE,
    });
  } catch (error) {
    if (error instanceof SessionError) {
      return NextResponse.json(
        { code: error.code },
        {
          status: error.code === "LOGIN_REQUIRED" ? 401 : 403,
          headers: NO_STORE,
        },
      );
    }
    console.error("[api/sso/attempt]", error);
    return NextResponse.json(
      { code: "SERVER_ERROR" },
      { status: 500, headers: NO_STORE },
    );
  }
}
