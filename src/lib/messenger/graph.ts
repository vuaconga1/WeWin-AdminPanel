import "server-only";

const GRAPH_TIMEOUT_MS = 8000;

function graphVersion() {
  return process.env.META_GRAPH_VERSION?.trim() || "v21.0";
}

export function messengerWebhookUrl() {
  const origin = (process.env.NEXT_PUBLIC_ADMIN_ORIGIN || "http://localhost:3000").replace(/\/$/, "");
  return `${origin}/api/webhooks/messenger`;
}

async function graphFetch(path: string, token: string, init?: RequestInit) {
  const url = new URL(`https://graph.facebook.com/${graphVersion()}${path}`);
  url.searchParams.set("access_token", token);
  const res = await fetch(url, {
    ...init,
    signal: AbortSignal.timeout(GRAPH_TIMEOUT_MS),
    cache: "no-store",
  });
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok) {
    const message =
      body && typeof body.error === "object" && body.error && "message" in body.error
        ? String((body.error as { message?: string }).message)
        : `GRAPH_${res.status}`;
    throw new Error(message);
  }
  return body ?? {};
}

export async function fetchFacebookPageProfile(pageId: string, token: string) {
  const body = await graphFetch(`/${encodeURIComponent(pageId)}?fields=id,name`, token);
  const id = typeof body.id === "string" ? body.id : "";
  const name = typeof body.name === "string" ? body.name : "";
  if (!id || id !== pageId) throw new Error("PAGE_TOKEN_MISMATCH");
  return { id, name: name || pageId };
}

export async function subscribeFacebookPage(pageId: string, token: string) {
  if (!process.env.META_APP_SECRET?.trim()) return;
  await graphFetch(`/${encodeURIComponent(pageId)}/subscribed_apps`, token, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ subscribed_fields: ["messages", "messaging_postbacks"] }),
  });
}

export async function sendFacebookPageMessage(pageId: string, token: string, psid: string, text: string) {
  return graphFetch(`/${encodeURIComponent(pageId)}/messages`, token, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      recipient: { id: psid },
      messaging_type: "RESPONSE",
      message: { text },
    }),
  });
}

export async function fetchFacebookUserName(psid: string, token: string) {
  try {
    const body = await graphFetch(`/${encodeURIComponent(psid)}?fields=name,profile_pic`, token);
    return {
      name: typeof body.name === "string" ? body.name : psid,
      avatarUrl: typeof body.profile_pic === "string" ? body.profile_pic : null,
    };
  } catch {
    return { name: psid, avatarUrl: null };
  }
}
