"use client";

import { FriendButton } from "./desk-friends";

import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type ClipboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import {
  ChartNoAxesColumn,
  Image as ImageIcon,
  Loader2,
  Paperclip,
  Send,
  Smile,
  ThumbsUp,
} from "lucide-react";
import { ZaloAvatar } from "@/components/zalo/zalo-avatar";
import { EVERYONE_UID, type DeskMember, type DeskMention } from "@/lib/zalo-desk/mentions";
import {
  deskStickerKeywordCandidate,
  stickerKeywordSet,
} from "@/lib/zalo-desk/sticker-suggest";
import {
  loadDeskStickerKeywords,
  peekStickerSearch,
  searchDeskStickerHits,
} from "@/lib/zalo-desk/sticker-client";
import type { DeskStyleRange } from "@/lib/zalo-desk/text-styles";
import { DeskComposer, type DeskComposerHandle } from "./desk-composer";
import { DeskStickerPanel, type DeskSticker } from "./desk-sticker-panel";
import { DeskStickerSuggest } from "./desk-sticker-suggest";
import { useDeskMentions } from "./use-desk-mentions";

export type DeskComposerSendPayload = {
  text: string;
  styles: DeskStyleRange[];
  mentions: DeskMention[];
};

export type DeskComposerDockHandle = {
  focus: () => void;
  clear: () => void;
  restoreDraft: (value: string, spans: DeskMention[]) => void;
  serialize: () => { text: string; styles: DeskStyleRange[] };
  mentionsPayload: () => DeskMention[];
  receiveMembers: (rows: DeskMember[], more: boolean) => void;
  memberById: () => Map<string, DeskMember>;
};

type Props = {
  accountId: string;
  conversationTitle: string;
  groupId: string | null;
  busy: boolean;
  pendingCount: number;
  needMemberNames: boolean;
  seedMembersRef?: RefObject<{
    conversationId: string;
    rows: DeskMember[];
    more: boolean;
  } | null>;
  conversationId: string;
  attachSlot?: ReactNode;
  onTyping: () => void;
  onPaste: (event: ClipboardEvent<HTMLElement>) => void;
  onSend: (payload: DeskComposerSendPayload) => void;
  onSendLike: () => void;
  onSendSticker: (sticker: DeskSticker) => void;
  onPickImages: () => void;
  onPickFiles: () => void;
  onOpenBoard: () => void;
  onSessionExpired: () => void;
  onMembersChange?: (byId: Map<string, DeskMember>) => void;
};

export const DeskComposerDock = forwardRef<DeskComposerDockHandle, Props>(
  function DeskComposerDock(
    {
      accountId,
      conversationTitle,
      groupId,
      busy,
      pendingCount,
      needMemberNames,
      seedMembersRef,
      conversationId,
      attachSlot,
      onTyping,
      onPaste,
      onSend,
      onSendLike,
      onSendSticker,
      onPickImages,
      onPickFiles,
      onOpenBoard,
      onSessionExpired,
      onMembersChange,
    },
    ref,
  ) {
    const composerRef = useRef<DeskComposerHandle | null>(null);
    const [text, setText] = useState("");
    const [stickerOpen, setStickerOpen] = useState(false);
    const [stickerPanelQuery, setStickerPanelQuery] = useState("");
    const [formatOpen, setFormatOpen] = useState(false);
    const [composerExpanded, setComposerExpanded] = useState(false);
    const [stickerKeywords, setStickerKeywords] = useState<Set<string>>(new Set());
    const [stickerSuggest, setStickerSuggest] = useState<DeskSticker[]>([]);
    const mentions = useDeskMentions(
      groupId,
      text,
      setText,
      composerRef,
      needMemberNames,
    );

    useImperativeHandle(ref, () => ({
      focus: () => composerRef.current?.focus(),
      clear: () => {
        composerRef.current?.clear();
        setText("");
        setStickerSuggest([]);
        mentions.clear();
      },
      restoreDraft: (value, spans) => {
        const current = composerRef.current?.serialize().text ?? "";
        const prefix = current ? value + "\n" : value;
        composerRef.current?.prependDraft(prefix);
        setText(prefix + current);
        mentions.restore(spans, prefix.length);
      },
      serialize: () => composerRef.current?.serialize() ?? { text, styles: [] },
      mentionsPayload: () => mentions.payload,
      receiveMembers: (rows, more) => mentions.receiveMembers(rows, more),
      memberById: () => mentions.byId,
    }));

    useEffect(() => {
      onMembersChange?.(mentions.byId);
    }, [mentions.byId, onMembersChange]);

    useEffect(() => {
      const seed = seedMembersRef?.current;
      if (!seed || seed.conversationId !== conversationId) return;
      mentions.receiveMembers(seed.rows, seed.more);
      // Pull members if the info panel loaded before this dock mounted.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [conversationId]);

    useEffect(() => {
      let cancelled = false;
      void loadDeskStickerKeywords(accountId)
        .then((keywords) => {
          if (!cancelled) setStickerKeywords(stickerKeywordSet(keywords));
        })
        .catch(() => undefined);
      return () => {
        cancelled = true;
      };
    }, [accountId]);

    useEffect(() => {
      const keyword = deskStickerKeywordCandidate(text, stickerKeywords);
      if (!keyword || stickerOpen || !accountId) {
        setStickerSuggest([]);
        return;
      }
      const cached = peekStickerSearch(accountId, keyword, 16);
      if (cached) {
        setStickerSuggest(cached);
        return;
      }
      let cancelled = false;
      const timer = window.setTimeout(() => {
        void searchDeskStickerHits(accountId, keyword, 16)
          .then((stickers) => {
            if (!cancelled) setStickerSuggest(stickers);
          })
          .catch(() => {
            if (!cancelled) setStickerSuggest([]);
          });
      }, 180);
      return () => {
        cancelled = true;
        window.clearTimeout(timer);
      };
    }, [text, stickerKeywords, stickerOpen, accountId]);

    const suggestionList = useRef<HTMLDivElement>(null);
    useEffect(() => {
      suggestionList.current?.children[mentions.active]?.scrollIntoView({ block: "nearest" });
    }, [mentions.active, mentions.open]);

    function submit() {
      if (busy) return;
      const serialized = composerRef.current?.serialize() ?? { text, styles: [] };
      onSend({
        text: serialized.text || text,
        styles: serialized.styles,
        mentions: mentions.payload,
      });
    }

    return (
      <>
        {stickerSuggest.length > 0 && !stickerOpen ? (
          <DeskStickerSuggest
            stickers={stickerSuggest}
            busy={false}
            onSend={(sticker) => {
              setStickerSuggest([]);
              setText("");
              composerRef.current?.clear();
              mentions.clear();
              onSendSticker(sticker);
            }}
            onMore={() => {
              setStickerPanelQuery(
                deskStickerKeywordCandidate(text, stickerKeywords) || text.trim(),
              );
              setStickerOpen(true);
            }}
          />
        ) : null}
        {stickerOpen ? (
          <DeskStickerPanel
            accountId={accountId}
            busy={false}
            initialQuery={stickerPanelQuery}
            onClose={() => {
              setStickerOpen(false);
              setStickerPanelQuery("");
            }}
            onSend={(sticker) => onSendSticker(sticker)}
            onSessionExpired={onSessionExpired}
          />
        ) : null}
        {attachSlot}
        {mentions.open && !stickerOpen ? (
          <div ref={suggestionList} className="absolute bottom-full left-2 right-2 z-10 mb-1 max-h-60 overflow-auto rounded-lg border border-[#dce1e6] bg-white p-1 shadow-lg">
            {mentions.suggestions.map((member, i) => (
              <button
                key={member.id}
                type="button"
                className={`flex w-full items-center gap-2 rounded px-3 py-1.5 text-left text-sm hover:bg-blue-50 ${
                  i === mentions.active ? "bg-blue-50" : ""
                }`}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => mentions.choose(member)}
              >
                <ZaloAvatar
                  name={member.displayName}
                  avatarUrl={member.avatarUrl}
                  sizeClass="h-7 w-7"
                />
                {member.id === EVERYONE_UID ? "@all · Mọi người" : member.displayName}
              </button>
            ))}
            {mentions.failed ? (
              <button type="button" className="p-2 text-sm text-wewin-accent-blue"
                onMouseDown={e => e.preventDefault()} onClick={mentions.retry}>
                Tải lại danh sách thành viên
              </button>
            ) : !mentions.suggestions.length || mentions.loading ? (
              <p className="p-2 text-sm text-zinc-500">
                {mentions.loading ? "Đang tải thành viên…" : "Không tìm thấy thành viên"}
              </p>
            ) : null}
          </div>
        ) : null}
        <div className="flex h-9 items-center gap-0 px-2 pt-1">
          <button
            type="button"
            className={`grid h-8 w-8 place-items-center rounded-md hover:bg-[#f0f2f5] ${
              stickerOpen
                ? "bg-[var(--zd-blue-soft)] text-[var(--zd-blue)]"
                : "text-[#5a6a80]"
            }`}
            title="Sticker"
            onClick={() => {
              setStickerPanelQuery("");
              setStickerOpen((open) => !open);
            }}
          >
            <Smile className="h-[18px] w-[18px]" />
          </button>
          <button
            type="button"
            className="grid h-8 w-8 place-items-center rounded-md text-[#5a6a80] hover:bg-[#f0f2f5]"
            title="Gửi ảnh / video"
            onClick={onPickImages}
          >
            <ImageIcon className="h-[18px] w-[18px]" />
          </button>
          <button
            type="button"
            className="grid h-8 w-8 place-items-center rounded-md text-[#5a6a80] hover:bg-[#f0f2f5]"
            title="Đính kèm tệp"
            onClick={onPickFiles}
          >
            <Paperclip className="h-[18px] w-[18px]" />
          </button>
          <FriendButton view={{ kind: "card" }} label="Gửi danh thiếp" />
          {groupId ? (
            <button
              type="button"
              title="Bình chọn nhóm"
              aria-label="Bình chọn nhóm"
              className="grid h-8 w-8 place-items-center rounded-md text-[#5a6a80] hover:bg-[#f0f2f5]"
              onClick={() => {
                setStickerOpen(false);
                onOpenBoard();
              }}
            >
              <ChartNoAxesColumn size={18} />
            </button>
          ) : null}
          {groupId ? (
            <button
              type="button"
              title="Nhắc tên thành viên"
              onMouseDown={e => e.preventDefault()}
              className="grid h-8 w-8 place-items-center rounded-md text-[15px] font-medium text-[#5a6a80] hover:bg-[#f0f2f5]"
              onClick={() => {
                setStickerOpen(false);
                const input = composerRef.current;
                const pos = input?.selectionStart ?? text.length;
                const prefix = text.slice(0, pos);
                const insert = prefix && !/\s$/.test(prefix) ? " @" : "@";
                input?.replaceRange(pos, input.selectionEnd, insert);
              }}
            >
              @
            </button>
          ) : null}
          <button
            type="button"
            title="Định dạng tin nhắn (Ctrl + Shift + X)"
            aria-label="Định dạng tin nhắn"
            onClick={() => {
              setStickerOpen(false);
              setFormatOpen((open) => !open);
              composerRef.current?.focus();
            }}
            className={`grid h-8 min-w-8 place-items-center rounded-md px-1 text-[13px] font-semibold hover:bg-[#f0f2f5] ${
              formatOpen
                ? "bg-[var(--zd-blue-soft)] text-[var(--zd-blue)]"
                : "text-[#5a6a80]"
            }`}
          >
            A
          </button>
        </div>
        <div className="flex items-end gap-1 px-3 pb-2 pt-0.5">
          <div className="min-w-0 flex-1">
            <DeskComposer
              ref={composerRef}
              text={text}
              expanded={composerExpanded}
              formatOpen={formatOpen}
              placeholder={`Nhập ${groupId ? "@, " : ""}tin nhắn tới ${conversationTitle}`}
              onToggleFormat={() => setFormatOpen((open) => !open)}
              onToggleExpand={() => setComposerExpanded((open) => !open)}
              onChange={(value, caret) => {
                setStickerOpen(false);
                mentions.change(value, caret);
                if (value.trim()) onTyping();
              }}
              onClick={() => mentions.close()}
              onPaste={onPaste}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if (mentions.open && !stickerOpen) {
                  if (e.key === "Escape") {
                    mentions.close();
                    return;
                  }
                  if (
                    mentions.suggestions.length &&
                    ["ArrowDown", "ArrowUp"].includes(e.key)
                  ) {
                    e.preventDefault();
                    mentions.move(e.key === "ArrowDown" ? 1 : -1);
                    return;
                  }
                  const suggestion = mentions.suggestions[mentions.active];
                  if (suggestion && !e.shiftKey && ["Tab", "Enter"].includes(e.key)) {
                    e.preventDefault();
                    mentions.choose(suggestion);
                    return;
                  }
                }
                if (e.key === "Enter" && (e.shiftKey || e.ctrlKey || e.metaKey)) {
                  e.preventDefault();
                  document.execCommand("insertText", false, "\n");
                  return;
                }
                if (e.key === "Enter") {
                  e.preventDefault();
                  submit();
                }
              }}
            />
          </div>
          {text.trim() || pendingCount > 0 || busy ? (
            <button
              type="button"
              disabled={busy || (!text.trim() && pendingCount === 0)}
              onMouseDown={event => event.preventDefault()}
              onClick={() => {
                composerRef.current?.focus();
                submit();
              }}
              className="mb-0.5 grid h-8 w-8 place-items-center rounded-full text-[var(--zd-blue)] hover:bg-[var(--zd-blue-soft)] disabled:opacity-40"
              title="Gửi"
            >
              {busy ? (
                <Loader2 className="h-[18px] w-[18px] animate-spin" />
              ) : (
                <Send className="h-[18px] w-[18px]" />
              )}
            </button>
          ) : (
            <button
              type="button"
              disabled={busy}
              onMouseDown={event => event.preventDefault()}
              onClick={() => onSendLike()}
              className="mb-0.5 grid h-8 w-8 place-items-center rounded-full text-[var(--zd-blue)] hover:bg-[var(--zd-blue-soft)] disabled:opacity-40"
              title="Gửi thích"
            >
              <ThumbsUp className="h-[18px] w-[18px]" />
            </button>
          )}
        </div>
      </>
    );
  },
);
