"use client";

import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  type ClipboardEvent,
  type KeyboardEvent,
} from "react";
import {
  AlignLeft,
  Bold,
  Eraser,
  IndentDecrease,
  IndentIncrease,
  Italic,
  List,
  ListOrdered,
  Maximize2,
  Minimize2,
  Redo2,
  Strikethrough,
  Underline,
  Undo2,
} from "lucide-react";
import {
  parseDeskStyleRanges,
  type DeskStyleRange,
  type DeskTextStyleCode,
} from "@/lib/zalo-desk/text-styles";

export type DeskComposerHandle = {
  focus: () => void;
  setSelectionRange: (start: number, end: number) => void;
  replaceRange: (start: number, end: number, insert: string) => void;
  clear: () => void;
  prependDraft: (prefix: string) => void;
  serialize: () => { text: string; styles: DeskStyleRange[] };
  readonly selectionStart: number;
  readonly selectionEnd: number;
};

type Props = {
  text: string;
  placeholder: string;
  expanded: boolean;
  formatOpen: boolean;
  onToggleFormat: () => void;
  onToggleExpand: () => void;
  onChange: (text: string, caret: number) => void;
  onPaste: (event: ClipboardEvent<HTMLElement>) => void;
  onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
  onClick: () => void;
};

const COLOR_CLASS: Record<string, string> = {
  c_db342e: "text-[#db342e]",
  c_f27806: "text-[#f27806]",
  c_f7b503: "text-[#c99200]",
  c_15a85f: "text-[#15a85f]",
};

function caretOffsets(root: HTMLElement): { start: number; end: number } {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0 || !root.contains(sel.anchorNode)) {
    const len = serializeEditor(root).text.length;
    return { start: len, end: len };
  }
  const range = sel.getRangeAt(0);
  const pre = range.cloneRange();
  pre.selectNodeContents(root);
  pre.setEnd(range.startContainer, range.startOffset);
  const start = pre.toString().length;
  pre.setEnd(range.endContainer, range.endOffset);
  const end = pre.toString().length;
  return { start, end };
}

function setCaret(root: HTMLElement, start: number, end: number) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let remainingStart = start;
  let remainingEnd = end;
  let startNode: Node = root;
  let startOff = 0;
  let endNode: Node = root;
  let endOff = 0;
  let foundStart = false;
  let node = walker.nextNode();
  while (node) {
    const len = node.textContent?.length ?? 0;
    if (!foundStart && remainingStart <= len) {
      startNode = node;
      startOff = remainingStart;
      foundStart = true;
    } else if (!foundStart) {
      remainingStart -= len;
    }
    if (remainingEnd <= len) {
      endNode = node;
      endOff = remainingEnd;
      break;
    }
    remainingEnd -= len;
    node = walker.nextNode();
  }
  const range = document.createRange();
  range.setStart(startNode, startOff);
  range.setEnd(endNode, endOff);
  const sel = window.getSelection();
  sel?.removeAllRanges();
  sel?.addRange(range);
}

function styleFromElement(el: HTMLElement): DeskTextStyleCode[] {
  const styles: DeskTextStyleCode[] = [];
  const tag = el.tagName;
  if (tag === "B" || tag === "STRONG") styles.push("b");
  if (tag === "I" || tag === "EM") styles.push("i");
  if (tag === "U") styles.push("u");
  if (tag === "S" || tag === "STRIKE" || tag === "DEL") styles.push("s");
  const weight = el.style.fontWeight;
  if (weight === "bold" || Number(weight) >= 600) styles.push("b");
  if (el.style.fontStyle === "italic") styles.push("i");
  const deco = `${el.style.textDecoration} ${el.style.textDecorationLine}`;
  if (deco.includes("underline")) styles.push("u");
  if (deco.includes("line-through")) styles.push("s");
  const color = (el.dataset.zdColor || "").trim();
  if (color === "c_db342e" || color === "c_f27806" || color === "c_f7b503" || color === "c_15a85f") {
    styles.push(color);
  }
  const size = (el.dataset.zdSize || "").trim();
  if (size === "f_13" || size === "f_18") styles.push(size);
  if (el.dataset.zdList === "lst_1" || el.dataset.zdList === "lst_2") {
    styles.push(el.dataset.zdList);
  }
  const indent = Number(el.dataset.zdIndent || 0);
  if (indent > 0) styles.push("ind_$");
  return styles;
}

function serializeEditor(root: HTMLElement): { text: string; styles: DeskStyleRange[] } {
  let text = "";
  const marks: Array<{ start: number; end: number; st: DeskTextStyleCode; indentSize?: number }> = [];

  function pushText(value: string, active: Array<{ st: DeskTextStyleCode; indentSize?: number }>) {
    if (!value) return;
    const start = text.length;
    text += value;
    const end = text.length;
    for (const mark of active) {
      marks.push({ start, end, st: mark.st, indentSize: mark.indentSize });
    }
  }

  function walk(node: Node, active: Array<{ st: DeskTextStyleCode; indentSize?: number }>) {
    if (node.nodeType === Node.TEXT_NODE) {
      pushText(node.textContent ?? "", active);
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as HTMLElement;
    if (el.tagName === "BR") {
      pushText("\n", active);
      return;
    }
    const next = [...active];
    for (const st of styleFromElement(el)) {
      const indentSize = st === "ind_$" ? Math.max(1, Number(el.dataset.zdIndent || 1)) : undefined;
      if (!next.some((mark) => mark.st === st)) next.push({ st, indentSize });
    }
    const block = ["DIV", "P", "LI"].includes(el.tagName);
    if (block && text.length > 0 && !text.endsWith("\n")) pushText("\n", active);
    for (const child of Array.from(el.childNodes)) walk(child, next);
  }

  for (const child of Array.from(root.childNodes)) walk(child, []);
  const styles = parseDeskStyleRanges(
    marks.map((mark) => ({
      start: mark.start,
      len: mark.end - mark.start,
      st: mark.st,
      indentSize: mark.indentSize,
    })),
    text.length,
  );
  return { text, styles };
}

function closestEditor(node: Node | null, root: HTMLElement): HTMLElement | null {
  let current: Node | null = node;
  while (current && current !== root) {
    if (current instanceof HTMLElement) return current;
    current = current.parentNode;
  }
  return root;
}

export const DeskComposer = forwardRef<DeskComposerHandle, Props>(function DeskComposer(
  {
    text,
    placeholder,
    expanded,
    formatOpen,
    onToggleFormat,
    onToggleExpand,
    onChange,
    onPaste,
    onKeyDown,
    onClick,
  },
  ref,
) {
  const editorRef = useRef<HTMLDivElement | null>(null);
  const lastText = useRef(text);

  useImperativeHandle(ref, () => ({
    focus: () => editorRef.current?.focus(),
    setSelectionRange: (start, end) => {
      const root = editorRef.current;
      if (!root) return;
      root.focus();
      setCaret(root, start, end);
    },
    replaceRange: (start, end, insert) => {
      const root = editorRef.current;
      if (!root) return;
      root.focus();
      setCaret(root, start, end);
      document.execCommand("insertText", false, insert);
      const next = serializeEditor(root);
      lastText.current = next.text;
      onChange(next.text, start + insert.length);
    },
    clear: () => {
      const root = editorRef.current;
      if (!root) return;
      root.innerHTML = "";
      lastText.current = "";
    },
    prependDraft: (prefix) => {
      const root = editorRef.current;
      if (!root) return;
      const empty = !root.textContent && !lastText.current;
      root.prepend(document.createTextNode(prefix));
      lastText.current = serializeEditor(root).text;
      if (empty && document.activeElement === root) setCaret(root, prefix.length, prefix.length);
    },
    serialize: () => {
      const root = editorRef.current;
      return root ? serializeEditor(root) : { text: "", styles: [] };
    },
    get selectionStart() {
      const root = editorRef.current;
      return root ? caretOffsets(root).start : 0;
    },
    get selectionEnd() {
      const root = editorRef.current;
      return root ? caretOffsets(root).end : 0;
    },
  }));

  useEffect(() => {
    const root = editorRef.current;
    if (!root) return;
    if (text === lastText.current) return;
    if (text === "") {
      root.innerHTML = "";
      lastText.current = "";
      return;
    }
    if (text !== serializeEditor(root).text) {
      root.textContent = text;
    }
    lastText.current = text;
  }, [text]);

  function emitChange() {
    const root = editorRef.current;
    if (!root) return;
    const next = serializeEditor(root);
    lastText.current = next.text;
    onChange(next.text, caretOffsets(root).start);
  }

  function applyCommand(command: string) {
    const root = editorRef.current;
    if (!root) return;
    root.focus();
    document.execCommand(command, false);
    emitChange();
  }

  function wrapSelection(mutator: (span: HTMLSpanElement) => void) {
    const root = editorRef.current;
    const sel = window.getSelection();
    if (!root || !sel || sel.rangeCount === 0 || sel.isCollapsed) return;
    const range = sel.getRangeAt(0);
    if (!root.contains(range.commonAncestorContainer)) return;
    const span = document.createElement("span");
    mutator(span);
    try {
      range.surroundContents(span);
    } catch {
      const extracted = range.extractContents();
      span.appendChild(extracted);
      range.insertNode(span);
    }
    sel.removeAllRanges();
    const next = document.createRange();
    next.selectNodeContents(span);
    sel.addRange(next);
    emitChange();
  }

  function applyColor(code: DeskTextStyleCode | "") {
    wrapSelection((span) => {
      if (!code) {
        span.dataset.zdColor = "";
        return;
      }
      span.dataset.zdColor = code;
      span.className = COLOR_CLASS[code] ?? "";
    });
  }

  function applySize(code: "f_13" | "f_18" | "") {
    wrapSelection((span) => {
      span.dataset.zdSize = code;
      span.className = code === "f_13" ? "text-[13px]" : code === "f_18" ? "text-[18px]" : "";
    });
  }

  function applyList(kind: "lst_1" | "lst_2") {
    const root = editorRef.current;
    if (!root) return;
    root.focus();
    document.execCommand(kind === "lst_1" ? "insertUnorderedList" : "insertOrderedList", false);
    root.querySelectorAll("ul,ol").forEach((list) => {
      (list as HTMLElement).dataset.zdList = list.tagName === "OL" ? "lst_2" : "lst_1";
    });
    emitChange();
  }

  function applyIndent(delta: number) {
    const root = editorRef.current;
    const sel = window.getSelection();
    if (!root || !sel) return;
    const host = closestEditor(sel.anchorNode, root);
    const block = host?.closest("[data-zd-indent],div,p,li") as HTMLElement | null;
    const target = block && root.contains(block) ? block : root;
    const current = Number(target.dataset.zdIndent || 0);
    const next = Math.max(0, Math.min(8, current + delta));
    if (target === root) {
      wrapSelection((span) => {
        span.dataset.zdIndent = String(next || "");
      });
    } else {
      target.dataset.zdIndent = next ? String(next) : "";
      target.style.paddingLeft = next ? `${next * 16}px` : "";
    }
    emitChange();
  }

  function clearFormat() {
    const root = editorRef.current;
    if (!root) return;
    root.focus();
    document.execCommand("removeFormat", false);
    document.execCommand("insertUnorderedList", false);
    const plain = serializeEditor(root).text;
    root.textContent = plain;
    lastText.current = plain;
    onChange(plain, plain.length);
  }

  const btn =
    "grid h-8 w-8 place-items-center rounded-md text-[#3d4d63] hover:bg-[#f0f2f5] disabled:opacity-40";

  return (
    <div>
      {formatOpen ? (
        <p className="px-3 pt-1 text-[12px] text-[#8a94a6]">
          Nhắn Ctrl + Shift + X để định dạng tin nhắn
        </p>
      ) : null}
      <div
        ref={editorRef}
        role="textbox"
        aria-multiline="true"
        aria-placeholder={placeholder}
        contentEditable
        suppressContentEditableWarning
        data-placeholder={placeholder}
        onInput={emitChange}
        onPaste={onPaste}
        onKeyDown={(event) => {
          if (event.ctrlKey && event.shiftKey && event.key.toLowerCase() === "x") {
            event.preventDefault();
            onToggleFormat();
            return;
          }
          onKeyDown(event);
        }}
        onClick={onClick}
        className={`desk-composer max-h-36 min-h-[32px] min-w-0 flex-1 overflow-y-auto whitespace-pre-wrap break-words bg-transparent px-1 py-1.5 text-[14px] leading-[1.45] text-[#081c36] outline-none empty:before:pointer-events-none empty:before:text-[#8a94a6] empty:before:content-[attr(data-placeholder)] ${
          expanded ? "max-h-80 min-h-[120px]" : ""
        }`}
      />
      {formatOpen ? (
        <div className="flex flex-wrap items-center gap-0.5 px-2 pb-1">
          <button type="button" className={btn} title="Đậm" onMouseDown={(e) => e.preventDefault()} onClick={() => applyCommand("bold")}>
            <Bold className="h-4 w-4" />
          </button>
          <button type="button" className={btn} title="Nghiêng" onMouseDown={(e) => e.preventDefault()} onClick={() => applyCommand("italic")}>
            <Italic className="h-4 w-4" />
          </button>
          <button type="button" className={btn} title="Gạch dưới" onMouseDown={(e) => e.preventDefault()} onClick={() => applyCommand("underline")}>
            <Underline className="h-4 w-4" />
          </button>
          <button type="button" className={btn} title="Gạch ngang" onMouseDown={(e) => e.preventDefault()} onClick={() => applyCommand("strikeThrough")}>
            <Strikethrough className="h-4 w-4" />
          </button>
          <span className="mx-0.5 inline-flex items-center gap-0.5" title="Màu chữ">
            <span className="px-1 text-[13px] font-semibold text-[#3d4d63] underline decoration-2">A</span>
            <button type="button" title="Đỏ" className="h-4 w-4 rounded-sm bg-[#db342e]" onMouseDown={(e) => e.preventDefault()} onClick={() => applyColor("c_db342e")} />
            <button type="button" title="Cam" className="h-4 w-4 rounded-sm bg-[#f27806]" onMouseDown={(e) => e.preventDefault()} onClick={() => applyColor("c_f27806")} />
            <button type="button" title="Vàng" className="h-4 w-4 rounded-sm bg-[#f7b503]" onMouseDown={(e) => e.preventDefault()} onClick={() => applyColor("c_f7b503")} />
            <button type="button" title="Xanh" className="h-4 w-4 rounded-sm bg-[#15a85f]" onMouseDown={(e) => e.preventDefault()} onClick={() => applyColor("c_15a85f")} />
            <button type="button" title="Màu mặc định" className="h-4 w-4 rounded-sm border border-[#cfd6de] bg-white" onMouseDown={(e) => e.preventDefault()} onClick={() => applyColor("")} />
          </span>
          <button type="button" className={`${btn} text-[11px] font-semibold`} title="Cỡ nhỏ" onMouseDown={(e) => e.preventDefault()} onClick={() => applySize("f_13")}>
            A
          </button>
          <button type="button" className={`${btn} text-[15px] font-semibold underline`} title="Cỡ lớn" onMouseDown={(e) => e.preventDefault()} onClick={() => applySize("f_18")}>
            A
          </button>
          <button type="button" className={`${btn} text-[12px]`} title="Cỡ thường" onMouseDown={(e) => e.preventDefault()} onClick={() => applySize("")}>
            Aa
          </button>
          <button type="button" className={btn} title="Xóa định dạng" onMouseDown={(e) => e.preventDefault()} onClick={clearFormat}>
            <Eraser className="h-4 w-4" />
          </button>
          <button type="button" className={btn} title="Danh sách" onMouseDown={(e) => e.preventDefault()} onClick={() => applyList("lst_1")}>
            <List className="h-4 w-4" />
          </button>
          <button type="button" className={btn} title="Danh sách số" onMouseDown={(e) => e.preventDefault()} onClick={() => applyList("lst_2")}>
            <ListOrdered className="h-4 w-4" />
          </button>
          <button type="button" className={btn} title="Tăng thụt lề" onMouseDown={(e) => e.preventDefault()} onClick={() => applyIndent(1)}>
            <IndentIncrease className="h-4 w-4" />
          </button>
          <button type="button" className={btn} title="Giảm thụt lề" onMouseDown={(e) => e.preventDefault()} onClick={() => applyIndent(-1)}>
            <IndentDecrease className="h-4 w-4" />
          </button>
          <button type="button" className={btn} title="Hoàn tác" onMouseDown={(e) => e.preventDefault()} onClick={() => applyCommand("undo")}>
            <Undo2 className="h-4 w-4" />
          </button>
          <button type="button" className={btn} title="Làm lại" onMouseDown={(e) => e.preventDefault()} onClick={() => applyCommand("redo")}>
            <Redo2 className="h-4 w-4" />
          </button>
          <button type="button" className={btn} title={expanded ? "Thu gọn" : "Mở rộng"} onMouseDown={(e) => e.preventDefault()} onClick={onToggleExpand}>
            {expanded ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
          </button>
        </div>
      ) : null}
    </div>
  );
});
