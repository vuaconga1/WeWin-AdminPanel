import { NextResponse } from "next/server";
import { requirePanelApi } from "@/lib/api-auth";
import { messageForCode } from "@/lib/admin-users/schemas";
import {
  AdminUsersError,
  clearOwnAvatar,
  getOwnAvatar,
  getOwnAvatarMeta,
  setOwnAvatar,
} from "@/lib/admin-users/service";

export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "private, no-store" };

function avatarHeaders(meta: { mimeType: string; updatedAt: string }) {
  return {
    ...NO_STORE,
    "Content-Type": meta.mimeType,
    "X-Avatar-Updated": meta.updatedAt,
  };
}

/**
 * Existence check without loading image bytes.
 * Missing avatar → 204 (not 404) so DevTools does not spam "Failed to load resource".
 */
export async function HEAD() {
  const auth = await requirePanelApi({ allowTeaching: true });
  if (!auth.ok) {
    return new NextResponse(null, {
      status: auth.status,
      headers: NO_STORE,
    });
  }

  const meta = await getOwnAvatarMeta(auth.user);
  if (!meta) {
    return new NextResponse(null, { status: 204, headers: NO_STORE });
  }
  return new NextResponse(null, {
    status: 200,
    headers: avatarHeaders(meta),
  });
}

export async function GET(request: Request) {
  const auth = await requirePanelApi({ allowTeaching: true });
  if (!auth.ok) {
    return NextResponse.json(
      { code: auth.code },
      { status: auth.status, headers: NO_STORE },
    );
  }

  const url = new URL(request.url);
  // Quiet probe for the sidebar — always 200 JSON, never 404 when unset.
  if (url.searchParams.get("meta") === "1") {
    const meta = await getOwnAvatarMeta(auth.user);
    return NextResponse.json(
      { avatarUpdatedAt: meta?.updatedAt ?? null },
      { headers: NO_STORE },
    );
  }

  const avatar = await getOwnAvatar(auth.user);
  if (!avatar) {
    return new NextResponse(null, { status: 204, headers: NO_STORE });
  }

  return new NextResponse(new Uint8Array(avatar.data), {
    status: 200,
    headers: avatarHeaders(avatar),
  });
}

export async function POST(request: Request) {
  const auth = await requirePanelApi({ allowTeaching: true });
  if (!auth.ok) {
    return NextResponse.json(
      { code: auth.code },
      { status: auth.status, headers: NO_STORE },
    );
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json(
      {
        code: "INVALID_INPUT",
        message: messageForCode("INVALID_INPUT"),
      },
      { status: 400, headers: NO_STORE },
    );
  }

  const file = form.get("avatar");
  if (!(file instanceof File)) {
    return NextResponse.json(
      {
        code: "AVATAR_REQUIRED",
        message: messageForCode("AVATAR_REQUIRED"),
      },
      { status: 400, headers: NO_STORE },
    );
  }

  try {
    const meta = await setOwnAvatar(auth.user, file);
    return NextResponse.json(
      { ok: true, avatarUpdatedAt: meta.updatedAt },
      { headers: NO_STORE },
    );
  } catch (err) {
    if (err instanceof AdminUsersError) {
      const status =
        err.code === "NOT_FOUND"
          ? 404
          : err.code === "AVATAR_TOO_LARGE"
            ? 413
            : 400;
      return NextResponse.json(
        { code: err.code, message: err.message },
        { status, headers: NO_STORE },
      );
    }
    console.error("[account/avatar POST]", err);
    return NextResponse.json(
      { code: "SERVER_ERROR", message: "Không cập nhật được ảnh đại diện." },
      { status: 500, headers: NO_STORE },
    );
  }
}

export async function DELETE() {
  const auth = await requirePanelApi({ allowTeaching: true });
  if (!auth.ok) {
    return NextResponse.json(
      { code: auth.code },
      { status: auth.status, headers: NO_STORE },
    );
  }

  try {
    await clearOwnAvatar(auth.user);
    return NextResponse.json({ ok: true }, { headers: NO_STORE });
  } catch (err) {
    if (err instanceof AdminUsersError) {
      const status = err.code === "NOT_FOUND" ? 404 : 400;
      return NextResponse.json(
        { code: err.code, message: err.message },
        { status, headers: NO_STORE },
      );
    }
    console.error("[account/avatar DELETE]", err);
    return NextResponse.json(
      { code: "SERVER_ERROR", message: "Không xoá được ảnh đại diện." },
      { status: 500, headers: NO_STORE },
    );
  }
}
