"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  ChevronDown,
  Link2,
  Loader2,
  RefreshCw,
  UserRound,
  X,
} from "lucide-react";
import { ZaloAvatar } from "@/components/zalo/zalo-avatar";
import type { ZaloMessage } from "@/lib/zalo/mock-data";
import type {
  OaAccountInfoDto,
  OaConversationInfoDto,
} from "@/lib/zalo/oa-info-types";

type Props = {
  conversationId: string | null;
  customerName: string | null;
  avatarUrl: string | null;
  userId: string | null;
  oaName: string;
  oaId: string;
  authorized: boolean;
  canEdit: boolean;
  refreshing?: boolean;
  messages?: ZaloMessage[];
  info: OaConversationInfoDto | null;
  oaAccount: OaAccountInfoDto | null;
  onRefreshProfile?: () => void;
  onInfoChange?: (info: OaConversationInfoDto) => void;
  onClose?: () => void;
};

const URL_RE = /https?:\/\/[^\s<>"']+/gi;

function formatQuotaTime(raw: string | null | undefined): string | null {
  if (!raw || raw === "0") return null;
  const n = Number(raw);
  if (Number.isFinite(n) && n > 1e11) {
    return new Date(n).toLocaleString("vi-VN");
  }
  return raw;
}

function Section({
  title,
  defaultOpen = true,
  children,
}: {
  title: string;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className="border-b border-[#eef0f2]">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between px-4 py-3 text-left"
      >
        <span className="text-[14px] font-semibold text-[#081c36]">{title}</span>
        <ChevronDown
          className={`h-4 w-4 text-zinc-400 transition ${open ? "rotate-0" : "-rotate-90"}`}
        />
      </button>
      {open ? <div className="px-4 pb-3">{children}</div> : null}
    </section>
  );
}

function Field({
  label,
  value,
}: {
  label: string;
  value: string | null | undefined;
}) {
  return (
    <p className="text-[12px] text-zinc-600">
      <span className="text-zinc-400">{label}: </span>
      {value || "—"}
    </p>
  );
}

export function ZaloOaInfoPanel({
  conversationId,
  customerName,
  avatarUrl,
  userId,
  oaName,
  oaId,
  authorized,
  canEdit,
  refreshing = false,
  messages = [],
  info,
  oaAccount,
  onRefreshProfile,
  onInfoChange,
  onClose,
}: Props) {
  const [alias, setAlias] = useState("");
  const [phone, setPhone] = useState("");
  const [address, setAddress] = useState("");
  const [notes, setNotes] = useState("");
  const [tagDraft, setTagDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    setAlias(info?.userAlias || "");
    setPhone(info?.phone || "");
    setAddress(info?.address || "");
    setNotes(info?.notes || "");
    setSaveError(null);
  }, [info]);

  const media = useMemo(
    () =>
      messages.filter(
        (msg) =>
          Boolean(msg.mediaUrl) &&
          (msg.mediaType === "image" ||
            msg.mediaType === "sticker" ||
            msg.mediaType === "gif" ||
            msg.mediaType === "video"),
      ),
    [messages],
  );
  const files = useMemo(
    () => messages.filter((msg) => msg.mediaType === "file"),
    [messages],
  );
  const links = useMemo(() => {
    const seen = new Set<string>();
    const rows: { url: string; title: string }[] = [];
    for (const msg of messages) {
      const payloadUrl =
        msg.payload && typeof msg.payload.url === "string" ? msg.payload.url : "";
      const found = [...(msg.text.match(URL_RE) ?? []), payloadUrl].filter(Boolean);
      for (const raw of found) {
        const url = raw.replace(/[),.]+$/, "");
        if (seen.has(url)) continue;
        seen.add(url);
        rows.push({ url, title: url.replace(/^https?:\/\//, "") });
      }
    }
    return rows;
  }, [messages]);

  async function saveProfile() {
    if (!conversationId || !canEdit) return;
    setSaving(true);
    setSaveError(null);
    try {
      const res = await fetch(
        `/api/zalo/conversations/${encodeURIComponent(conversationId)}/info`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({
            userAlias: alias,
            phone,
            address,
            notes,
          }),
        },
      );
      const json = (await res.json().catch(() => null)) as {
        ok?: boolean;
        info?: OaConversationInfoDto;
        code?: string;
      } | null;
      if (!res.ok || !json?.ok || !json.info) {
        setSaveError(json?.code || "UPDATE_FAILED");
        return;
      }
      onInfoChange?.(json.info);
    } catch {
      setSaveError("NETWORK_ERROR");
    } finally {
      setSaving(false);
    }
  }

  async function toggleTag(tagName: string, remove: boolean) {
    if (!conversationId || !canEdit) return;
    setSaving(true);
    setSaveError(null);
    try {
      const res = await fetch(
        `/api/zalo/conversations/${encodeURIComponent(conversationId)}/tags`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({ tagName, remove }),
        },
      );
      const json = (await res.json().catch(() => null)) as {
        ok?: boolean;
        info?: OaConversationInfoDto;
        code?: string;
      } | null;
      if (!res.ok || !json?.ok || !json.info) {
        setSaveError(json?.code || "TAG_FAILED");
        return;
      }
      onInfoChange?.(json.info);
      setTagDraft("");
    } catch {
      setSaveError("NETWORK_ERROR");
    } finally {
      setSaving(false);
    }
  }

  if (!customerName) {
    return (
      <div className="grid h-full place-items-center px-4 text-center text-[12px] text-zinc-400">
        <div>
          <UserRound className="mx-auto mb-2 h-8 w-8" aria-hidden />
          Chưa chọn hội thoại
        </div>
      </div>
    );
  }

  const oa = oaAccount?.oa || null;
  const oaDisplay =
    (typeof oa?.name === "string" && oa.name) ||
    (typeof oa?.oa_name === "string" && oa.oa_name) ||
    oaName;
  const followers =
    typeof oa?.num_follower === "number"
      ? oa.num_follower
      : typeof oa?.follower === "number"
        ? oa.follower
        : null;
  const pkg =
    (typeof oa?.package_name === "string" && oa.package_name) ||
    (typeof oa?.packageName === "string" && oa.packageName) ||
    null;

  return (
    <div className="flex h-full min-h-0 flex-col bg-white">
      <header className="relative flex h-[52px] shrink-0 items-center justify-center border-b border-[#eef0f2] px-4">
        <h2 className="px-8 text-center text-[15px] font-semibold text-[#081c36]">
          Thông tin hội thoại
        </h2>
        {onClose ? (
          <button
            type="button"
            onClick={onClose}
            className="absolute right-3 grid h-8 w-8 place-items-center rounded-lg text-zinc-500 hover:bg-[#f0f2f5]"
            title="Đóng"
          >
            <X className="h-4 w-4" />
          </button>
        ) : null}
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="flex flex-col items-center px-4 pb-4 pt-5">
          <ZaloAvatar
            name={customerName}
            avatarUrl={avatarUrl}
            sizeClass="h-16 w-16"
            textClass="text-lg"
          />
          <p className="mt-3 max-w-full break-words text-center text-[16px] font-semibold text-[#081c36]">
            {info?.userAlias || customerName}
          </p>
          <p className="mt-0.5 break-all text-center text-[12px] text-zinc-500">
            {userId || "—"}
          </p>
          {onRefreshProfile ? (
            <div className="mt-4 flex w-full justify-center">
              <button
                type="button"
                disabled={refreshing}
                onClick={onRefreshProfile}
                className="flex min-w-[88px] flex-col items-center gap-1.5 text-[11px] text-[#3d4a5c] disabled:opacity-50"
                title="Làm mới hồ sơ"
              >
                <span className="grid h-10 w-10 place-items-center rounded-full bg-[#f1f3f5] text-[#081c36]">
                  {refreshing ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                  ) : (
                    <RefreshCw className="h-4 w-4" aria-hidden />
                  )}
                </span>
                <span className="whitespace-nowrap text-center leading-tight">
                  Làm mới hồ sơ
                </span>
              </button>
            </div>
          ) : null}
        </div>

        <Section title="Hồ sơ khách">
          <div className="space-y-1">
            <Field
              label="Quan tâm OA"
              value={
                info?.isFollower == null
                  ? null
                  : info.isFollower
                    ? "Đang quan tâm"
                    : "Chưa / đã bỏ quan tâm"
              }
            />
            <Field label="Tên chia sẻ" value={info?.sharedName} />
            <Field label="Ngày sinh" value={info?.userDob} />
            <Field
              label="Tư vấn OpenAPI (ước tính)"
              value={
                info
                  ? info.csWindowOpen
                    ? `Còn mở${info.csWindowEndsAt ? ` đến ${new Date(info.csWindowEndsAt).toLocaleString("vi-VN")}` : ""}`
                    : info.lastInboundAt ? "Đã qua 7 ngày từ tin khách gần nhất" : "Chưa rõ lần tương tác cuối"
                  : null
              }
            />
          </div>
          {canEdit ? (
            <div className="mt-2 space-y-1.5">
              <input
                value={alias}
                onChange={(e) => setAlias(e.target.value)}
                className="w-full rounded-lg border border-[#e5e7eb] px-2 py-1.5 text-[13px]"
                placeholder="Biệt danh"
              />
              <input
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="w-full rounded-lg border border-[#e5e7eb] px-2 py-1.5 text-[13px]"
                placeholder="Số điện thoại"
              />
              <input
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                className="w-full rounded-lg border border-[#e5e7eb] px-2 py-1.5 text-[13px]"
                placeholder="Địa chỉ"
              />
              <textarea
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                rows={2}
                className="w-full rounded-lg border border-[#e5e7eb] px-2 py-1.5 text-[13px]"
                placeholder="Ghi chú nội bộ panel"
              />
              {saveError ? (
                <p className="text-[11px] text-rose-700">{saveError}</p>
              ) : null}
              <button
                type="button"
                disabled={saving}
                onClick={() => void saveProfile()}
                className="rounded-full bg-[var(--zd-blue)] px-3 py-1.5 text-[12px] font-medium text-white disabled:opacity-50"
              >
                Lưu hồ sơ
              </button>
            </div>
          ) : (
            <div className="mt-2 space-y-1">
              <Field label="SĐT" value={info?.phone} />
              <Field label="Địa chỉ" value={info?.address} />
              <Field label="Ghi chú" value={info?.notes} />
            </div>
          )}
        </Section>

        <Section title="Nhãn">
          <div className="flex flex-wrap gap-1">
            {(info?.tags || []).map((tag) => (
              <button
                key={tag}
                type="button"
                disabled={!canEdit || saving}
                onClick={() => void toggleTag(tag, true)}
                className="rounded-full bg-[#e8f3ff] px-2 py-0.5 text-[11px] text-[var(--zd-blue)] disabled:opacity-60"
                title={canEdit ? "Gỡ nhãn" : tag}
              >
                {tag}
              </button>
            ))}
            {!info?.tags?.length ? (
              <p className="text-[12px] text-zinc-400">Chưa gắn nhãn</p>
            ) : null}
          </div>
          {canEdit ? (
            <div className="mt-2 flex gap-1">
              <input
                value={tagDraft}
                onChange={(e) => setTagDraft(e.target.value)}
                list="oa-tag-list"
                className="min-w-0 flex-1 rounded-lg border border-[#e5e7eb] px-2 py-1.5 text-[13px]"
                placeholder="Gắn nhãn OA"
              />
              <datalist id="oa-tag-list">
                {(info?.oaTags || []).map((tag) => (
                  <option key={tag} value={tag} />
                ))}
              </datalist>
              <button
                type="button"
                disabled={saving || !tagDraft.trim()}
                onClick={() => void toggleTag(tagDraft.trim(), false)}
                className="rounded-lg bg-[#f1f3f5] px-2 text-[12px] font-medium"
              >
                Gắn
              </button>
            </div>
          ) : null}
        </Section>

        {info?.customInfoAvailable ? (
          <Section title="Thông tin tuỳ chỉnh" defaultOpen={false}>
            {Object.keys(info.customInfo || {}).length ? (
              Object.entries(info.customInfo || {}).map(([key, value]) => (
                <Field key={key} label={key} value={value} />
              ))
            ) : (
              <p className="text-[12px] text-zinc-400">Chưa có dữ liệu</p>
            )}
          </Section>
        ) : null}

        <Section title="Hạn mức gửi">
          {info?.quota ? (
            <div className="space-y-1">
              <Field
                label="Tương tác gần nhất"
                value={formatQuotaTime(info.quota.lastInteraction)}
              />
              <Field
                label="Tin truyền thông còn lại / ngày"
                value={
                  info.quota.promotionDailyRemain == null
                    ? null
                    : String(info.quota.promotionDailyRemain)
                }
              />
              <Field
                label="Tin truyền thông còn lại / tháng"
                value={
                  info.quota.promotionMonthlyRemain == null
                    ? null
                    : String(info.quota.promotionMonthlyRemain)
                }
              />
            </div>
          ) : (
            <p className="text-[12px] text-zinc-400">
              OA chưa cấp quyền xem hạn mức, hoặc chưa lấy được quota.
            </p>
          )}
          {info?.zns.available ? (
            <p className="mt-2 text-[12px] text-zinc-600">
              ZNS còn {info.zns.remainingQuota ?? "—"} / {info.zns.dailyQuota ?? "—"} hôm nay
            </p>
          ) : (
            <p className="mt-2 text-[12px] text-zinc-400">
              OA chưa có quyền gửi ZNS theo SĐT.
            </p>
          )}
        </Section>

        <Section title="Official Account">
          <div className="rounded-xl bg-[#f7f8fa] px-3 py-2.5">
            <p className="text-[13px] font-medium text-[#081c36]">{oaDisplay}</p>
            <p className="mt-0.5 text-[12px] text-zinc-500">
              ID {oaId || "—"} · {authorized ? "Đã ủy quyền" : "Chưa ủy quyền"}
            </p>
            {followers != null ? (
              <p className="mt-0.5 text-[12px] text-zinc-500">
                {followers} người quan tâm
                {pkg ? ` · ${pkg}` : ""}
              </p>
            ) : null}
          </div>
        </Section>

        <Section title="Ảnh/Video">
          {media.length ? (
            <div className="grid grid-cols-3 gap-1">
              {media.slice(-9).map((item) => (
                <a
                  key={item.id}
                  href={item.mediaUrl ?? undefined}
                  target="_blank"
                  rel="noreferrer"
                  className="aspect-square overflow-hidden rounded-md bg-[#f1f3f5]"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={item.mediaUrl ?? ""}
                    alt={item.text || "Ảnh"}
                    className="h-full w-full object-cover"
                    referrerPolicy="no-referrer"
                  />
                </a>
              ))}
            </div>
          ) : (
            <p className="py-2 text-center text-[12px] text-zinc-400">
              Chưa có ảnh trong hội thoại này
            </p>
          )}
        </Section>

        <Section title="File">
          {files.length ? (
            <ul className="space-y-1">
              {files.slice(-8).map((item) => (
                <li key={item.id}>
                  <a
                    href={item.mediaUrl || undefined}
                    target="_blank"
                    rel="noreferrer"
                    className="block truncate text-[13px] text-[var(--zd-blue)]"
                  >
                    {item.mediaName || item.text}
                  </a>
                </li>
              ))}
            </ul>
          ) : (
            <p className="py-2 text-center text-[12px] text-zinc-400">
              Chưa có file trong hội thoại này
            </p>
          )}
        </Section>

        <Section title="Link">
          {links.length ? (
            <ul className="space-y-1">
              {links.slice(0, 8).map((item) => (
                <li key={item.url}>
                  <a
                    href={item.url}
                    target="_blank"
                    rel="noreferrer"
                    className="flex items-start gap-2 rounded-lg px-1 py-1.5 hover:bg-[#f7f8fa]"
                  >
                    <Link2 className="mt-0.5 h-4 w-4 shrink-0 text-[var(--zd-blue)]" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-medium text-[#081c36]">
                        {item.title}
                      </span>
                      <span className="block truncate text-[12px] text-[var(--zd-blue)]">
                        {item.url}
                      </span>
                    </span>
                  </a>
                </li>
              ))}
            </ul>
          ) : (
            <p className="py-2 text-center text-[12px] text-zinc-400">
              Chưa có link trong hội thoại này
            </p>
          )}
        </Section>
      </div>
    </div>
  );
}
