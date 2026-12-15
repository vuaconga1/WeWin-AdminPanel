import { Link2 } from "lucide-react";
import { splitMentions } from "@/lib/zalo-desk/mentions";

const linkPattern = /(https?:\/\/[^\s<>"']+)/gi;

function webUrl(value: string) {
  if (!/^https?:\/\//i.test(value)) return null;
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

export function DeskMessageText({ text, names, link }: {
  text: string;
  names: string[];
  link?: string | null;
}) {
  const parts = text.split(linkPattern);
  const target = link || (parts.length === 3 && !parts[0] && !parts[2] ? parts[1] : "");
  const preview = webUrl(target);
  const host = preview?.hostname.replace(/^www\./, "");
  const lines = text.split("\n");
  const title = preview && lines.length > 1 && lines.at(-2) === target && !webUrl(lines.at(-1)!)
    ? lines.pop() : null;

  return (
    <>
      {lines.join("\n").split(linkPattern).map((part, index) => {
        const url = index % 2 ? part.replace(/[.,;!]+$/, "") : "";
        if (webUrl(url)) {
          return (
            <span key={index}>
              <a href={url} target="_blank" rel="noopener noreferrer"
                className="text-[#0068ff] [overflow-wrap:anywhere] hover:underline">{url}</a>
              {part.slice(url.length)}
            </span>
          );
        }
        return <span key={index}>{splitMentions(part, names).map((piece, i) =>
          i % 2 ? <span className="text-[#0068ff]" key={i}>{piece}</span> : piece
        )}</span>;
      })}
      {preview ? (
        <a href={preview.href} target="_blank" rel="noopener noreferrer"
          className="mt-2 flex min-w-0 items-center gap-2 border-t border-black/10 pt-2 hover:underline">
          <Link2 className="h-4 w-4 shrink-0 text-[#0068ff]" />
          <span className="min-w-0">
            <span className="line-clamp-2 break-words text-[13px] font-semibold">{title || host}</span>
            <span className="block truncate text-xs text-[#0068ff]">{host}</span>
          </span>
        </a>
      ) : null}
    </>
  );
}
