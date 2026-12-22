"use client";

import { useEffect, useState } from "react";
import { Loader2, X } from "lucide-react";
import type { OaZbsTemplateDetailDto } from "@/lib/zalo/oa-info-types";

type TemplateOption = {
  templateId: string;
  templateName: string;
  status: string;
};

type Props = {
  mode: "request_user_info" | "list" | "zbs" | "zns";
  conversationId: string;
  templates: TemplateOption[];
  phone?: string | null;
  sending: boolean;
  onClose: () => void;
  onSent: () => void;
  onError: (code: string) => void;
};

const BUTTON_TYPES = [
  { value: "oa.open.url", label: "Mở URL" },
  { value: "oa.open.phone", label: "Gọi điện" },
  { value: "oa.open.sms", label: "Gửi SMS" },
  { value: "oa.query.show", label: "Hiện tin" },
  { value: "oa.query.hide", label: "Ẩn tin" },
] as const;

export function ZaloOaTemplateForms({
  mode,
  conversationId,
  templates,
  phone,
  sending,
  onClose,
  onSent,
  onError,
}: Props) {
  const [busy, setBusy] = useState(false);
  const [title, setTitle] = useState("WeWIN cần thông tin liên hệ");
  const [subtitle, setSubtitle] = useState(
    "Vui lòng chia sẻ họ tên, số điện thoại và địa chỉ để trung tâm hỗ trợ.",
  );
  const [imageUrl, setImageUrl] = useState("");
  const [elements, setElements] = useState([
    { title: "", subtitle: "", url: "" },
  ]);
  const [buttons, setButtons] = useState<
    Array<{
      title: string;
      type: (typeof BUTTON_TYPES)[number]["value"];
      value: string;
    }>
  >([]);
  const [templateId, setTemplateId] = useState(templates[0]?.templateId || "");
  const [detail, setDetail] = useState<OaZbsTemplateDetailDto | null>(null);
  const [params, setParams] = useState<Record<string, string>>({});
  const [confirmZns, setConfirmZns] = useState(false);

  useEffect(() => {
    if ((mode !== "zbs" && mode !== "zns") || !templateId) {
      setDetail(null);
      return;
    }
    let cancelled = false;
    void fetch(`/api/zalo/oa-info?templateId=${encodeURIComponent(templateId)}`, {
      cache: "no-store",
      credentials: "same-origin",
    })
      .then((res) => res.json())
      .then((json: { template?: OaZbsTemplateDetailDto | null }) => {
        if (cancelled) return;
        const next = json.template || null;
        setDetail(next);
        const nextParams: Record<string, string> = {};
        for (const p of next?.listParams || []) nextParams[p.name] = "";
        setParams(nextParams);
      })
      .catch(() => {
        if (!cancelled) setDetail(null);
      });
    return () => {
      cancelled = true;
    };
  }, [mode, templateId]);

  async function post(body: Record<string, unknown>) {
    setBusy(true);
    try {
      const res = await fetch(
        `/api/zalo/conversations/${encodeURIComponent(conversationId)}/template`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify(body),
        },
      );
      const json = (await res.json().catch(() => null)) as {
        ok?: boolean;
        code?: string;
      } | null;
      if (!res.ok || !json?.ok) {
        onError(json?.code || "SEND_FAILED");
        return;
      }
      onSent();
    } catch {
      onError("NETWORK_ERROR");
    } finally {
      setBusy(false);
    }
  }

  const disabled = sending || busy;

  return (
    <div className="border-t border-[#eef0f2] bg-[#f7f8fa] px-3 py-2">
      <div className="mb-2 flex items-center justify-between">
        <p className="text-[12px] font-semibold text-[#081c36]">
          {mode === "request_user_info"
            ? "Xin thông tin khách"
            : mode === "list"
              ? "Tin danh sách"
              : mode === "zns"
                ? "Gửi ZNS theo SĐT"
                : "Gửi mẫu ZBS"}
        </p>
        <button
          type="button"
          onClick={onClose}
          className="grid h-7 w-7 place-items-center rounded-md hover:bg-white"
          aria-label="Đóng"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {mode === "request_user_info" ? (
        <div className="space-y-1.5">
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={100}
            className="w-full rounded-lg border border-[#e5e7eb] bg-white px-2 py-1.5 text-[13px]"
            placeholder="Tiêu đề"
          />
          <textarea
            value={subtitle}
            onChange={(e) => setSubtitle(e.target.value)}
            maxLength={500}
            rows={2}
            className="w-full rounded-lg border border-[#e5e7eb] bg-white px-2 py-1.5 text-[13px]"
            placeholder="Mô tả"
          />
          <input
            value={imageUrl}
            onChange={(e) => setImageUrl(e.target.value)}
            className="w-full rounded-lg border border-[#e5e7eb] bg-white px-2 py-1.5 text-[13px]"
            placeholder="URL ảnh công khai (bắt buộc)"
          />
          <button
            type="button"
            disabled={disabled || !title.trim() || !subtitle.trim() || !imageUrl.trim()}
            onClick={() =>
              void post({
                kind: "request_user_info",
                title: title.trim(),
                subtitle: subtitle.trim(),
                imageUrl: imageUrl.trim(),
              })
            }
            className="inline-flex items-center gap-1 rounded-full bg-[var(--zd-blue)] px-3 py-1.5 text-[12px] font-medium text-white disabled:opacity-50"
          >
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
            Gửi yêu cầu
          </button>
        </div>
      ) : null}

      {mode === "list" ? (
        <div className="space-y-1.5">
          {elements.map((el, index) => (
            <div key={`el-${index}`} className="space-y-1 rounded-lg bg-white p-1.5">
              <input
                value={el.title}
                onChange={(e) =>
                  setElements((prev) =>
                    prev.map((row, i) =>
                      i === index ? { ...row, title: e.target.value } : row,
                    ),
                  )
                }
                maxLength={100}
                className="w-full rounded-lg border border-[#e5e7eb] bg-white px-2 py-1.5 text-[13px]"
                placeholder={`Tiêu đề mục ${index + 1}`}
              />
              <input
                value={el.subtitle}
                onChange={(e) =>
                  setElements((prev) =>
                    prev.map((row, i) =>
                      i === index ? { ...row, subtitle: e.target.value } : row,
                    ),
                  )
                }
                maxLength={500}
                className="w-full rounded-lg border border-[#e5e7eb] bg-white px-2 py-1.5 text-[13px]"
                placeholder="Mô tả (tuỳ chọn)"
              />
              <input
                value={el.url}
                onChange={(e) =>
                  setElements((prev) =>
                    prev.map((row, i) =>
                      i === index ? { ...row, url: e.target.value } : row,
                    ),
                  )
                }
                className="w-full rounded-lg border border-[#e5e7eb] bg-white px-2 py-1.5 text-[13px]"
                placeholder="URL khi bấm mục (tuỳ chọn)"
              />
            </div>
          ))}
          {elements.length < 5 ? (
            <button
              type="button"
              onClick={() =>
                setElements((prev) => [...prev, { title: "", subtitle: "", url: "" }])
              }
              className="text-[12px] font-medium text-[var(--zd-blue)]"
            >
              Thêm mục
            </button>
          ) : null}
          {buttons.map((btn, index) => (
            <div key={`btn-${index}`} className="space-y-1 rounded-lg bg-white p-1.5">
              <div className="grid grid-cols-2 gap-1.5">
                <input
                  value={btn.title}
                  onChange={(e) =>
                    setButtons((prev) =>
                      prev.map((row, i) =>
                        i === index ? { ...row, title: e.target.value } : row,
                      ),
                    )
                  }
                  maxLength={100}
                  className="rounded-lg border border-[#e5e7eb] bg-white px-2 py-1.5 text-[13px]"
                  placeholder="Tên nút"
                />
                <select
                  value={btn.type}
                  onChange={(e) =>
                    setButtons((prev) =>
                      prev.map((row, i) =>
                        i === index
                          ? {
                              ...row,
                              type: e.target.value as (typeof BUTTON_TYPES)[number]["value"],
                            }
                          : row,
                      ),
                    )
                  }
                  className="rounded-lg border border-[#e5e7eb] bg-white px-2 py-1.5 text-[13px]"
                >
                  {BUTTON_TYPES.map((item) => (
                    <option key={item.value} value={item.value}>
                      {item.label}
                    </option>
                  ))}
                </select>
              </div>
              <input
                value={btn.value}
                onChange={(e) =>
                  setButtons((prev) =>
                    prev.map((row, i) =>
                      i === index ? { ...row, value: e.target.value } : row,
                    ),
                  )
                }
                className="w-full rounded-lg border border-[#e5e7eb] bg-white px-2 py-1.5 text-[13px]"
                placeholder={
                  btn.type === "oa.open.sms" ? "SĐT|nội dung SMS" : "URL / SĐT / nội dung nút"
                }
              />
            </div>
          ))}
          {buttons.length < 5 ? (
            <button
              type="button"
              onClick={() =>
                setButtons((prev) => [
                  ...prev,
                  { title: "", type: "oa.open.url", value: "" },
                ])
              }
              className="text-[12px] font-medium text-[var(--zd-blue)]"
            >
              Thêm nút
            </button>
          ) : null}
          <button
            type="button"
            disabled={disabled || !elements[0]?.title.trim()}
            onClick={() =>
              void post({
                kind: "list",
                elements: elements
                  .filter((el) => el.title.trim())
                  .slice(0, 5)
                  .map((el) => ({
                    title: el.title.trim(),
                    subtitle: el.subtitle.trim() || undefined,
                    url: el.url.trim() || undefined,
                  })),
                buttons: buttons
                  .filter((btn) => btn.title.trim())
                  .slice(0, 5)
                  .map((btn) => {
                    const [phonePart, ...contentParts] = btn.value.split("|");
                    return {
                      title: btn.title.trim(),
                      type: btn.type,
                      url: btn.type === "oa.open.url" ? btn.value.trim() : undefined,
                      phone:
                        btn.type === "oa.open.phone"
                          ? btn.value.trim()
                          : btn.type === "oa.open.sms"
                            ? (phonePart || "").trim()
                            : undefined,
                      payload:
                        btn.type === "oa.query.show" || btn.type === "oa.query.hide"
                          ? btn.value.trim()
                          : undefined,
                      content:
                        btn.type === "oa.open.sms"
                          ? contentParts.join("|").trim() || btn.value.trim()
                          : undefined,
                    };
                  }),
              })
            }
            className="inline-flex items-center gap-1 rounded-full bg-[var(--zd-blue)] px-3 py-1.5 text-[12px] font-medium text-white disabled:opacity-50"
          >
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
            Gửi danh sách
          </button>
        </div>
      ) : null}

      {mode === "zbs" || mode === "zns" ? (
        <div className="space-y-1.5">
          {templates.length === 0 ? (
            <p className="text-[12px] text-zinc-500">
              OA chưa có mẫu ENABLE. Tạo và duyệt mẫu trên Zalo, không tạo trên panel.
            </p>
          ) : (
            <>
              <select
                value={templateId}
                onChange={(e) => setTemplateId(e.target.value)}
                className="w-full rounded-lg border border-[#e5e7eb] bg-white px-2 py-1.5 text-[13px]"
              >
                {templates.map((item) => (
                  <option key={item.templateId} value={item.templateId}>
                    {item.templateName}
                  </option>
                ))}
              </select>
              {(detail?.listParams || []).map((p) => (
                <input
                  key={p.name}
                  value={params[p.name] || ""}
                  onChange={(e) =>
                    setParams((prev) => ({ ...prev, [p.name]: e.target.value }))
                  }
                  className="w-full rounded-lg border border-[#e5e7eb] bg-white px-2 py-1.5 text-[13px]"
                  placeholder={`${p.name}${p.require ? " *" : ""}`}
                />
              ))}
              {mode === "zns" ? (
                <p className="text-[12px] text-zinc-600">
                  Gửi tới SĐT {phone || "chưa có trên hồ sơ"}. Zalo tính phí theo mẫu.
                </p>
              ) : null}
              {mode === "zns" && !confirmZns ? (
                <button
                  type="button"
                  disabled={disabled || !phone || !templateId}
                  onClick={() => setConfirmZns(true)}
                  className="rounded-full bg-amber-600 px-3 py-1.5 text-[12px] font-medium text-white disabled:opacity-50"
                >
                  Xác nhận gửi ZNS
                </button>
              ) : (
                <button
                  type="button"
                  disabled={disabled || !templateId || (mode === "zns" && !phone)}
                  onClick={() =>
                    void post({
                      templateId,
                      templateData: params,
                      channel: mode === "zns" ? "phone" : "uid",
                    })
                  }
                  className="inline-flex items-center gap-1 rounded-full bg-[var(--zd-blue)] px-3 py-1.5 text-[12px] font-medium text-white disabled:opacity-50"
                >
                  {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                  {mode === "zns" ? "Gửi ZNS" : "Gửi ZBS"}
                </button>
              )}
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}
