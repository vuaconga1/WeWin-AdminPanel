"use client";

import { useState } from "react";
import { splitMentions } from "@/lib/zalo-desk/mentions";
import { deskLinkCaption, isGenericLinkThumb, type DeskLinkMeta } from "@/lib/zalo-desk/message-meta";
import { deskStyleClassName, sliceDeskStyledText, type DeskStyleRange } from "@/lib/zalo-desk/text-styles";
import { DeskImage } from "./desk-media";

const linkPattern = /(https?:\/\/[^\s<>"']+)/gi;

function webUrl(value: string) {
  if (!/^https?:\/\//i.test(value)) return null;
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

function renderPlain(text: string, names: string[], styles: DeskStyleRange[] = []) {
  const slices = sliceDeskStyledText(text, styles);
  return slices.map((slice, sliceIndex) => (
    <span key={sliceIndex} className={deskStyleClassName(slice.styles) || undefined}>
      {slice.text.split(linkPattern).map((part, index) => {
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
    </span>
  ));
}

export function DeskMessageText({ text, names, link, image, preview, styles }: {
  text: string;
  names: string[];
  link?: string | null;
  image?: string | null;
  preview?: DeskLinkMeta | null;
  styles?: DeskStyleRange[] | null;
}) {
  const [imageBroken, setImageBroken] = useState(false);
  const parts = text.split(linkPattern);
  const target = link || (parts.length === 3 && !parts[0] && !parts[2] ? parts[1] : "");
  const page = webUrl(target);
  if (!page) return <>{renderPlain(text, names, styles ?? [])}</>;

  const host = preview?.src?.replace(/^www\./, "") || page.hostname.replace(/^www\./, "");
  const title = preview?.title?.trim() || "";
  const description = preview?.description?.trim() || "";
  const caption = deskLinkCaption(text, page.href, preview);
  const showImage = Boolean(image && !imageBroken && !isGenericLinkThumb(image) && image !== page.href);

  return (
    <div className="min-w-[220px] max-w-full">
      <a href={page.href} target="_blank" rel="noopener noreferrer"
        className="text-[#0068ff] [overflow-wrap:anywhere] hover:underline">
        {page.href}
      </a>
      {caption ? (
        <div className="mt-0.5 whitespace-pre-wrap break-words">{renderPlain(caption, names)}</div>
      ) : null}
      {showImage ? (
        <a href={page.href} target="_blank" rel="noopener noreferrer" className="mt-1.5 block overflow-hidden rounded-md">
          <DeskImage
            src={image!}
            alt={title || host}
            className="max-h-40 w-full object-cover"
            onError={() => setImageBroken(true)}
          />
        </a>
      ) : null}
      {title ? <div className="mt-1.5 text-[14px] font-bold text-[#081c36]">{title}</div> : null}
      {description ? <div className="mt-0.5 text-[13px] text-[#5a6a80]">{description}</div> : null}
      <a href={page.href} target="_blank" rel="noopener noreferrer"
        className="mt-0.5 block text-[13px] text-[#0068ff] hover:underline">
        {host}
      </a>
    </div>
  );
}
