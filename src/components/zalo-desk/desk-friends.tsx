"use client";

import { createContext, useContext, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ContactRound,
  MessageCircle,
  Pencil,
  Phone,
  UserRoundPlus,
  Users,
  X,
} from "lucide-react";
import { DeskCardRecipientPicker } from "./desk-card-recipient-picker";
import { DeskImage } from "./desk-media";
import { ZaloAvatar } from "@/components/zalo/zalo-avatar";
import type {
  ZaloDeskConversationDto,
  ZaloDeskMessageDto,
} from "@/lib/zalo-desk/realtime-events";
import type { DeskFriend, Relation } from "@/lib/zalo-desk/friend-service";

type Peer = {
  id: string;
  name: string;
  avatar?: string | null;
  fromGroup?: boolean;
};
export type FriendView =
  | { kind: "find" | "requests" | "card" }
  | { kind: "profile" | "invite"; peer: Peer };
export const FriendContext = createContext<((view: FriendView) => void) | null>(
  null,
);
const button =
  "inline-flex items-center justify-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-wewin-accent-blue hover:bg-blue-50 focus-visible:ring-2 disabled:opacity-50";
const input = "w-full rounded-lg border border-wewin-border px-3 py-2 text-sm";
const labels: Record<Relation, string> = {
  restricted: "Tài khoản hạn chế lời mời kết bạn",
  self: "Tài khoản của bạn",
  friend: "Đã kết bạn",
  sent: "Đã gửi lời mời",
  received: "Có lời mời kết bạn",
  available: "Chưa kết bạn",
};
const errors: Record<string, string> = {
  FRIEND_RESTRICTED: "Tài khoản này đang hạn chế lời mời kết bạn.",
  INVALID_PHONE: "Nhập số điện thoại Việt Nam với đầu 0 hoặc +84.",
  TOO_FAST: "Bạn vừa thao tác. Vui lòng chờ một lát.",
  FRIENDS_FAILED: "Không tải được danh sách bạn bè.",
  LOOKUP_FAILED: "Zalo chưa trả về tài khoản cho số điện thoại này.",
  USER_NOT_FOUND: "Không tìm thấy tài khoản.",
  RELATION_CHANGED: "Trạng thái kết bạn đã thay đổi.",
  CONTACT_NOT_AVAILABLE: "Liên hệ này không còn trong danh bạ.",
  ZALO_SESSION_EXPIRED: "Phiên Zalo đã hết hạn.",
  ACCOUNT_NOT_CONNECTED: "Nick Zalo đang ngoại tuyến.",
  CARD_SEND_UNCONFIRMED:
    "Chưa xác nhận được kết quả gửi. Kiểm tra hội thoại trước khi gửi lại.",
};
export async function requestJson(url: string, body?: object) {
  const res = await fetch(
    url,
    body
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }
      : { cache: "no-store" },
  );
  const data = await res.json();
  if (!res.ok)
    throw new Error(
      errors[data.code] ||
        "Zalo chưa xác nhận thao tác. Kiểm tra lại trạng thái.",
    );
  return data;
}

export function FriendButton({
  view,
  label,
}: {
  view: FriendView;
  label: string;
}) {
  const open = useContext(FriendContext);
  if (!open) return null;
  const Icon =
    view.kind === "card" || view.kind === "profile"
      ? ContactRound
      : UserRoundPlus;
  return (
    <button
      className={button}
      type="button"
      title={label}
      aria-label={label}
      onClick={() => open(view)}
    >
      <Icon size={17} />
      {view.kind === "card" && (
        <span className="hidden @min-[680px]:inline">Danh thiếp</span>
      )}
      {(view.kind === "profile" || view.kind === "invite") && label}
    </button>
  );
}

export function FriendBanner({
  accountId,
  peer,
  revision,
}: {
  accountId: string;
  peer: Peer;
  revision: number;
}) {
  const [status, setStatus] = useState<Relation | null>(null);
  useEffect(() => {
    let active = true;
    const refresh = async () => {
      if (document.hidden) return;
      try {
        const result = await requestJson(
          "/api/zalo-desk/accounts/" + accountId + "/friend-actions",
          {
            action: "status",
            uid: peer.id,
          },
        );
        if (active) setStatus(result.status);
      } catch {
        if (active) setStatus(null);
      }
    };
    void refresh();
    const timer = window.setInterval(refresh, 60000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [accountId, peer.id, revision]);
  if (status === "friend" || status === "self" || !status) return null;
  return (
    <div className="flex items-center justify-between border-b border-wewin-border bg-white px-3 text-xs">
      {labels[status]}
      <FriendButton
        view={{ kind: "profile", peer }}
        label={status === "available" ? "Kết bạn" : "Xem lời mời"}
      />
    </div>
  );
}

type Props = {
  accountId: string;
  accountName: string;
  ownId?: string | null;
  personal: boolean;
  view: FriendView;
  revision: number;
  destination?: ZaloDeskConversationDto | null;
  create: boolean;
  update: boolean;
  onClose: () => void;
  onChange: () => void;
  onOpen: (row: ZaloDeskConversationDto) => void;
  onSent: (message: ZaloDeskMessageDto, row: ZaloDeskConversationDto) => void;
};
export function FriendDialog(props: Props) {
  const { accountId, accountName, view, destination } = props;
  const dialog = useRef<HTMLDialogElement>(null);
  const mounted = useRef(false);
  const locked = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [mode, setMode] = useState<FriendView["kind"] | "share">(view.kind);
  const [peer, setPeer] = useState<Peer | null>(
    "peer" in view ? view.peer : null,
  );
  const [relation, setRelation] = useState<Relation | null>(null);
  const [query, setQuery] = useState("");
  const [details, setDetails] = useState<{
    name?: string;
    avatar?: string;
    cover?: string;
    gender?: string;
    birthday?: string;
    commonGroups?: number | null;
    conversationId?: string;
    nickname?: string | null;
    phone?: string;
    photos?: { id: string; url: string }[];
  } | null>(null);
  const [nicknameDraft, setNicknameDraft] = useState<string | null>(null);
  const [photoId, setPhotoId] = useState<string | null>(null);
  const [detailsFailed, setDetailsFailed] = useState(false);
  const [origin, setOrigin] = useState<"find" | "requests" | null>(null);
  const [hideFeed, setHideFeed] = useState(false);
  const [notice, setNotice] = useState("");
  function defaultMessage(person: Peer | null) {
    if (person?.fromGroup) {
      return `Xin chào, mình là ${accountName}. Mình biết bạn qua nhóm chung. Kết bạn với mình nhé!`.slice(
        0,
        150,
      );
    }
    return props.personal
      ? "Xin chào, mình muốn kết bạn với bạn."
      : "Xin chào, mình là nhân viên tư vấn của WeWIN English. Mình xin phép kết bạn để hỗ trợ bạn nhé!";
  }
  const [message, setMessage] = useState(() => defaultMessage(peer));
  const [requestsLoading, setRequestsLoading] = useState(true);
  const [requests, setRequests] = useState<{
    sent: (Peer & { message?: string })[];
    received: (Peer & { message?: string })[];
  }>({ sent: [], received: [] });
  const [tab, setTab] = useState<"received" | "sent">("received");
  const [friends, setFriends] = useState<DeskFriend[]>([]);
  const [offset, setOffset] = useState(0);
  const [more, setMore] = useState(false);
  const [selected, setSelected] = useState<DeskFriend[]>([]);
  const [includeCardPhone, setIncludeCardPhone] = useState(false);
  const [reload, setReload] = useState(0);
  const base = "/api/zalo-desk/accounts/" + accountId;
  const actionUrl = base + "/friend-actions";
  useEffect(() => {
    mounted.current = true;
    dialog.current?.showModal();
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (!peer) return;
    let live = true;
    setDetailsFailed(false);
    void requestJson(actionUrl, { action: "profile", uid: peer.id })
      .then((result) => {
        if (live) setDetails(result);
      })
      .catch(() => {
        if (live) setDetailsFailed(true);
      });
    return () => {
      live = false;
    };
  }, [peer, actionUrl, reload]);
  useEffect(() => {
    let live = true;
    async function load() {
      try {
        if (mode === "card") {
          const page = await requestJson(
            base +
              "/friends?" +
              new URLSearchParams({
                q: query,
                offset: String(offset),
                take: "50",
              }),
          );
          if (live) {
            setFriends(page.items);
            setMore(page.hasMore);
          }
        } else if (mode === "requests") {
          setRequestsLoading(true);
          const result = await requestJson(actionUrl, { action: "requests" });
          if (live) {
            setRequests(result);
            setRequestsLoading(false);
          }
        } else if (peer) {
          const result = await requestJson(actionUrl, {
            action: "status",
            uid: peer.id,
          });
          if (live) {
            setRelation(result.status);
            if (
              (mode === "share" &&
                result.status !== "friend" &&
                result.status !== "self") ||
              (mode === "invite" && result.status !== "available")
            )
              setMode("profile");
          }
        }
      } catch (e) {
        if (live) {
          setRequestsLoading(false);
          setError(e instanceof Error ? e.message : "Không thể tải dữ liệu.");
        }
      }
    }
    const timer = window.setTimeout(load, mode === "card" ? 200 : 0);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [actionUrl, base, mode, offset, query, peer, reload, props.revision]);

  async function run(work: () => Promise<void>) {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (e) {
      if (mounted.current) {
        setError(e instanceof Error ? e.message : "Thao tác thất bại.");
        setReload((i) => i + 1);
      }
    } finally {
      locked.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  function choose(person: Peer) {
    setNicknameDraft(null);
    setPhotoId(null);
    setMessage(defaultMessage(person));
    setOrigin(mode === "requests" ? "requests" : "find");
    setDetails(null);
    setHideFeed(false);
    setNotice("");
    setRelation(null);
    setPeer(person);
    setMode("profile");
    setError("");
  }
  function change(action: string) {
    if (!peer) return;
    void run(async () => {
      const result = await requestJson(actionUrl, {
        action,
        uid: peer.id,
        message,
        ...(action === "invite" && hideFeed ? { hideFeed: true } : {}),
      });
      if (mounted.current) {
        setRelation(result.status);
        setMode("profile");
        setNotice(result.warning || "");
        props.onChange();
      }
    });
  }
  async function sendCard(
    conversationId: string,
    uid: string,
    includePhone = false,
  ) {
    const data = await requestJson(
      `/api/zalo-desk/conversations/${conversationId}/send-card`,
      { uid, includePhone },
    );
    if (mounted.current) props.onSent(data.message, data.conversation);
  }
  function shareCard(recipient: ZaloDeskConversationDto) {
    if (
      !peer ||
      !props.create ||
      recipient.accountId !== accountId ||
      (relation !== "self" && relation !== "friend")
    )
      return;
    void run(async () => {
      await sendCard(recipient.id, peer.id);
      if (mounted.current) {
        setNotice(`Đã gửi danh thiếp đến ${recipient.title}.`);
        setMode("profile");
      }
    });
  }
  function sendCards() {
    if (!destination) return;
    void run(async () => {
      for (const friend of selected) {
        if (!mounted.current) break;
        await sendCard(
          destination.id,
          friend.id,
          includeCardPhone && Boolean(friend.phone),
        );
        if (!mounted.current) break;
        setSelected((rows) => rows.filter((row) => row.id !== friend.id));
      }
      if (mounted.current) props.onClose();
    });
  }
  const showProfile = mode === "profile" || mode === "invite";
  const activeChat =
    destination?.threadType === "USER" && destination.threadId === peer?.id
      ? destination
      : null;
  const nickname = details ? details.nickname : activeChat?.nickname;
  const name = nickname || details?.name || peer?.name || peer?.id || "";
  const phone = details?.phone?.trim();
  const callable =
    phone && /^\+?\d{7,15}$/.test(phone.replace(/[ ()-]/g, ""))
      ? phone.replace(/[ ()-]/g, "")
      : null;
  const photo = details?.photos?.find((item) => item.id === photoId);
  function saveNickname() {
    if (!details?.conversationId || nicknameDraft === null) return;
    const url =
      "/api/zalo-desk/conversations/" + details.conversationId + "/actions";
    void run(async () => {
      const result = await requestJson(url, {
        action: "setNickname",
        nickname: nicknameDraft.trim() || null,
      });
      if (mounted.current) {
        setDetails(
          (current) =>
            current && { ...current, nickname: result.conversation.nickname },
        );
        setNicknameDraft(null);
      }
    });
  }
  const primary =
    "inline-flex items-center justify-center gap-2 rounded-lg bg-wewin-accent-blue-bg px-4 py-2 text-sm font-semibold text-blue-800 hover:bg-blue-100 disabled:opacity-50";
  function back() {
    setError("");
    if (mode === "invite" || mode === "share") setMode("profile");
    else if (origin) {
      setMode(origin);
      setPeer(null);
      setDetails(null);
      setNotice("");
    }
  }
  const title =
    mode === "share"
      ? "Chia sẻ danh thiếp"
      : mode === "card"
        ? "Gửi danh thiếp"
        : mode === "requests"
          ? "Lời mời kết bạn"
          : mode === "profile"
            ? "Thông tin tài khoản"
            : mode === "invite"
              ? "Lời mời kết bạn"
              : "Thêm bạn";
  return (
    <dialog
      ref={dialog}
      aria-label={title}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) props.onClose();
      }}
      className={`fixed inset-0 m-auto max-h-[90dvh] overflow-auto rounded-2xl border border-wewin-border bg-white text-wewin-navy shadow-xl backdrop:bg-black/45 ${showProfile ? "w-[min(95vw,460px)]" : "w-[min(92vw,420px)] p-5"}`}
    >
      <header
        className={
          showProfile
            ? "sticky top-0 z-10 flex items-center gap-3 border-b border-wewin-border bg-white px-5 py-3 text-wewin-navy"
            : "mb-4 flex items-center gap-3"
        }
      >
        {(mode === "share" ||
          (showProfile && (mode === "invite" || origin))) && (
          <button
            className="rounded-lg p-2 hover:bg-wewin-bg"
            disabled={busy}
            aria-label="Quay lại"
            onClick={back}
          >
            <ArrowLeft size={17} />
          </button>
        )}
        <div>
          <h2 className="font-semibold">{title}</h2>
          <p className="text-xs text-zinc-500">
            {accountName}
            {mode === "card" && " → " + destination?.title}
          </p>
        </div>
        <button
          className={
            showProfile
              ? "ml-auto rounded-lg p-2 hover:bg-wewin-bg"
              : button + " ml-auto"
          }
          disabled={busy}
          aria-label="Đóng"
          onClick={props.onClose}
        >
          <X size={18} />
        </button>
      </header>
      <fieldset
        disabled={busy}
        className={showProfile ? "min-w-0 space-y-4 pb-5" : "space-y-3"}
      >
        {(mode === "find" || mode === "requests") && (
          <nav
            aria-label="Quản lý kết bạn"
            className="flex gap-2 border-b border-wewin-border pb-2"
          >
            <button
              aria-pressed={mode === "find"}
              className={
                button + (mode === "find" ? " bg-wewin-accent-blue-bg" : "")
              }
              onClick={() => {
                setMode("find");
                setPeer(null);
                setError("");
              }}
            >
              Tìm bạn
            </button>
            <button
              aria-pressed={mode === "requests"}
              className={
                button + (mode === "requests" ? " bg-wewin-accent-blue-bg" : "")
              }
              onClick={() => {
                setMode("requests");
                setError("");
              }}
            >
              Lời mời
            </button>
          </nav>
        )}
        {mode === "find" && (
          <form
            className="flex gap-1"
            onSubmit={(e) => {
              e.preventDefault();
              void run(async () => {
                const found = await requestJson(actionUrl, {
                  action: "find",
                  phone: query,
                });
                if (mounted.current)
                  choose({ ...found, name: found.name || found.id });
              });
            }}
          >
            <input
              autoFocus
              type="tel"
              aria-label="Số điện thoại"
              placeholder="Nhập số điện thoại"
              className={input}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <button className={button}>Tìm</button>
          </form>
        )}
        {mode === "requests" && (
          <>
            <div>
              {(["received", "sent"] as const).map((key) => (
                <button
                  key={key}
                  aria-pressed={tab === key}
                  className={button + (tab === key ? " bg-blue-50" : "")}
                  onClick={() => setTab(key)}
                >
                  {key === "received" ? "Đã nhận" : "Đã gửi"} (
                  {requests[key].length})
                </button>
              ))}
            </div>
            {requestsLoading && (
              <p role="status" className="text-sm text-zinc-500">
                Đang tải lời mời…
              </p>
            )}
            {!requestsLoading && !error && requests[tab].length === 0 && (
              <p className="text-sm text-zinc-500">Danh sách trống.</p>
            )}
            {requests[tab].map((p) => (
              <button
                key={p.id}
                className="block w-full rounded-lg p-2 text-left text-sm hover:bg-slate-50"
                onClick={() => choose(p)}
              >
                <strong>{p.name || p.id}</strong>
                <span className="block text-xs">{p.message}</span>
              </button>
            ))}
          </>
        )}
        {showProfile && peer && (
          <>
            <div>
              {details?.cover && (
                <DeskImage
                  src={details.cover}
                  alt=""
                  loading="eager"
                  className="aspect-[3/1] w-full object-cover"
                />
              )}
              <div className="flex items-end gap-3 px-5 pt-3">
                <div
                  className={`relative shrink-0 rounded-full bg-white p-1 shadow-sm ${details?.cover ? "-mt-9" : ""}`}
                >
                  <ZaloAvatar
                    name={name}
                    avatarUrl={details?.avatar || peer.avatar}
                    sizeClass="h-16 w-16"
                    textClass="text-lg"
                  />
                </div>
                <div className="min-w-0 flex-1 pb-1">
                  <div className="flex items-center gap-2">
                    <h3 className="min-w-0 break-words text-xl font-bold">
                      {name}
                    </h3>
                    {mode === "profile" &&
                      props.update &&
                      details?.conversationId &&
                      relation !== "self" && (
                        <button
                          type="button"
                          aria-label="Đổi tên gợi nhớ"
                          title="Đổi tên gợi nhớ"
                          className={button}
                          onClick={() => setNicknameDraft(nickname || "")}
                        >
                          <Pencil size={15} />
                        </button>
                      )}
                  </div>
                  <p role="status" className="text-xs text-zinc-600">
                    {relation
                      ? labels[relation]
                      : error
                        ? "Chưa xác định quan hệ"
                        : "Đang kiểm tra quan hệ…"}
                  </p>
                </div>
              </div>
            </div>
            {mode === "profile" ? (
              <>
                {nicknameDraft !== null && (
                  <form
                    className="mx-5 flex flex-wrap items-end gap-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      saveNickname();
                    }}
                  >
                    <label className="min-w-32 flex-1 text-xs text-zinc-600">
                      Tên gợi nhớ
                      <input
                        autoFocus
                        value={nicknameDraft}
                        maxLength={100}
                        className={input}
                        onChange={(e) => setNicknameDraft(e.target.value)}
                      />
                    </label>
                    <button
                      type="button"
                      className={button}
                      onClick={() => setNicknameDraft(null)}
                    >
                      Hủy
                    </button>
                    <button className={primary}>Lưu</button>
                  </form>
                )}
                <div className="mx-5 grid grid-cols-[repeat(auto-fit,minmax(100px,1fr))] gap-2">
                  {callable && relation !== "self" && (
                    <a
                      href={`tel:${callable}`}
                      className={
                        button + " bg-wewin-bg text-sm text-wewin-navy"
                      }
                    >
                      <Phone size={16} /> Gọi điện thoại
                    </a>
                  )}
                  {relation === "available" && props.create && (
                    <button
                      className={primary}
                      onClick={() => setMode("invite")}
                    >
                      <UserRoundPlus size={16} /> Kết bạn
                    </button>
                  )}
                  {relation === "sent" && props.update && (
                    <button className={button} onClick={() => change("undo")}>
                      Thu hồi lời mời
                    </button>
                  )}
                  {relation === "received" && props.update && (
                    <>
                      <button
                        className={primary}
                        onClick={() => change("accept")}
                      >
                        Đồng ý
                      </button>
                      <button
                        className={button}
                        onClick={() => change("reject")}
                      >
                        Từ chối
                      </button>
                    </>
                  )}
                  {props.create && relation !== "self" && (
                    <button
                      className={primary}
                      onClick={() =>
                        void run(async () => {
                          const data = await requestJson(actionUrl, {
                            action: "open",
                            uid: peer.id,
                          });
                          if (mounted.current) props.onOpen(data.conversation);
                        })
                      }
                    >
                      <MessageCircle size={16} /> Nhắn tin
                    </button>
                  )}
                </div>
                {props.create &&
                  (relation === "friend" || relation === "self") && (
                    <button
                      type="button"
                      className="mx-5 flex items-center gap-2 rounded-lg border border-wewin-border px-3 py-2 text-sm font-semibold text-wewin-navy hover:bg-wewin-bg"
                      onClick={() => {
                        setError("");
                        setNotice("");
                        setMode("share");
                      }}
                    >
                      <ContactRound size={17} /> Chia sẻ danh thiếp
                    </button>
                  )}
                {notice && (
                  <p role="status" className="mx-5 text-sm text-wewin-navy">
                    {notice}
                  </p>
                )}
                <section className="border-y border-wewin-border bg-white px-5 py-4">
                  <h3 className="mb-3 text-sm font-semibold">
                    Thông tin cá nhân
                  </h3>
                  {details ? (
                    <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
                      {nickname &&
                        details.name &&
                        nickname !== details.name && (
                          <>
                            <dt className="text-zinc-600">Tên Zalo</dt>
                            <dd>{details.name}</dd>
                          </>
                        )}
                      <dt className="text-zinc-600">Giới tính</dt>
                      <dd>{details.gender || "Chưa chia sẻ"}</dd>
                      <dt className="text-zinc-600">Ngày sinh</dt>
                      <dd>{details.birthday || "Chưa chia sẻ"}</dd>
                      <dt className="text-zinc-600">Điện thoại</dt>
                      <dd>{phone || "Chưa chia sẻ"}</dd>
                    </dl>
                  ) : (
                    <p className="text-sm text-zinc-500">
                      {detailsFailed
                        ? "Không tải được thông tin cá nhân."
                        : "Đang tải thông tin…"}
                    </p>
                  )}
                </section>
                {details && (
                  <section className="px-5">
                    <h3 className="mb-2 text-sm font-semibold">
                      Ảnh trong cuộc trò chuyện
                    </h3>
                    {details.photos?.length ? (
                      <>
                        <div className="grid grid-cols-3 gap-2">
                          {details.photos.map((item, index) => (
                            <button
                              key={item.id}
                              type="button"
                              aria-pressed={photoId === item.id}
                              aria-label={`Xem ảnh ${index + 1}`}
                              className="aspect-[4/3] overflow-hidden rounded-lg bg-wewin-bg"
                              onClick={() =>
                                setPhotoId(photoId === item.id ? null : item.id)
                              }
                            >
                              <DeskImage
                                src={item.url}
                                alt=""
                                loading="lazy"
                                className="h-full w-full object-cover"
                              />
                            </button>
                          ))}
                        </div>
                        {photo && (
                          <DeskImage
                            src={photo.url}
                            alt="Ảnh đã chọn"
                            className="mt-3 max-h-72 w-full rounded-lg object-contain"
                          />
                        )}
                      </>
                    ) : (
                      <p className="rounded-lg border border-dashed border-wewin-border px-3 py-4 text-sm text-zinc-500">
                        Chưa có ảnh trong lịch sử Desk.
                      </p>
                    )}
                  </section>
                )}
                {details?.commonGroups != null && (
                  <p className="mx-5 flex items-center gap-2 border-t border-wewin-border pt-3 text-sm">
                    <Users size={16} /> Nhóm chung ({details.commonGroups})
                  </p>
                )}
              </>
            ) : (
              <form
                className="space-y-4 px-5"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (
                    relation === "available" &&
                    message.trim() &&
                    props.create
                  )
                    change("invite");
                }}
              >
                <label
                  className="block text-sm font-semibold"
                  htmlFor="desk-invite-message"
                >
                  Lời nhắn kết bạn
                </label>
                <div className="rounded-xl border border-wewin-border p-3 focus-within:border-wewin-accent-blue">
                  <textarea
                    id="desk-invite-message"
                    maxLength={150}
                    rows={3}
                    className="w-full resize-y text-sm outline-none"
                    value={message}
                    onChange={(e) => setMessage(e.target.value)}
                  />
                  <p className="text-right text-xs text-zinc-500">
                    {message.length}/150 ký tự
                  </p>
                </div>
                {props.update && (
                  <label className="flex cursor-pointer items-center justify-between gap-3 rounded-lg bg-wewin-bg p-3 text-sm">
                    Chặn người này xem nhật ký của tôi
                    <input
                      type="checkbox"
                      role="switch"
                      checked={hideFeed}
                      onChange={(e) => setHideFeed(e.target.checked)}
                      className="relative h-5 w-9 shrink-0 cursor-pointer appearance-none rounded-full bg-zinc-300 after:absolute after:left-0.5 after:top-0.5 after:size-4 after:rounded-full after:bg-white checked:bg-wewin-navy checked:after:translate-x-4 focus-visible:outline-2"
                    />
                  </label>
                )}
                <div className="flex justify-end gap-2 border-t border-wewin-border pt-3">
                  <button type="button" className={button} onClick={back}>
                    Thông tin
                  </button>
                  <button
                    className={primary}
                    disabled={
                      !props.create ||
                      relation !== "available" ||
                      !message.trim()
                    }
                  >
                    Gửi lời mời
                  </button>
                </div>
              </form>
            )}
          </>
        )}
        {mode === "share" && peer && (
          <DeskCardRecipientPicker
            accountId={accountId}
            contactName={name}
            onSend={shareCard}
          />
        )}
        {mode === "card" && (
          <>
            <input
              autoFocus
              aria-label="Tìm danh thiếp"
              className={input}
              placeholder="Tìm tên hoặc số điện thoại"
              value={query}
              onChange={(e) => {
                setOffset(0);
                setQuery(e.target.value);
              }}
            />
            <div className="max-h-64 overflow-auto">
              {[
                ...(props.ownId
                  ? [
                      {
                        id: props.ownId,
                        displayName: accountName,
                        avatarUrl: null,
                        phone: null,
                      },
                    ]
                  : []),
                ...friends.filter((f) => f.id !== props.ownId),
              ].map((f) => (
                <label
                  key={f.id}
                  className="flex cursor-pointer items-center gap-2 rounded-lg p-2 text-sm hover:bg-slate-50"
                >
                  <input
                    type="checkbox"
                    checked={selected.some((row) => row.id === f.id)}
                    onChange={(e) =>
                      setSelected((rows) =>
                        e.target.checked
                          ? [...rows, f]
                          : rows.filter((row) => row.id !== f.id),
                      )
                    }
                  />
                  <ZaloAvatar
                    name={f.displayName}
                    avatarUrl={f.avatarUrl}
                    sizeClass="h-8 w-8"
                  />
                  {f.displayName}
                  {f.id === props.ownId && " (Tôi)"}
                </label>
              ))}
            </div>
            <div>
              {offset > 0 && (
                <button
                  className={button}
                  onClick={() => setOffset(offset - 50)}
                >
                  Trang trước
                </button>
              )}
              {more && (
                <button
                  className={button}
                  onClick={() => setOffset(offset + 50)}
                >
                  Trang sau
                </button>
              )}
            </div>
            {selected.length > 0 && (
              <p className="text-xs text-zinc-600">
                Đã chọn {selected.map((f) => f.displayName).join(", ")}
              </p>
            )}
            {selected.some((f) => f.phone) && (
              <label className="flex gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={includeCardPhone}
                  onChange={(e) => setIncludeCardPhone(e.target.checked)}
                />
                Đính kèm số điện thoại có trong danh bạ
              </label>
            )}
            <button
              disabled={!selected.length}
              className={button}
              onClick={sendCards}
            >
              Gửi {selected.length || ""} danh thiếp
            </button>
          </>
        )}
      </fieldset>
      {busy && (
        <p role="status" className="mt-2 text-xs">
          Đang xử lý…
        </p>
      )}
      {error && (
        <div role="alert" className="mx-3 my-2 text-sm text-rose-700">
          {error}{" "}
          <button
            className={button}
            onClick={() => {
              setError("");
              setReload((i) => i + 1);
            }}
          >
            Cập nhật
          </button>
        </div>
      )}
    </dialog>
  );
}
