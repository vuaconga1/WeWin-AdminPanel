"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { LockKeyhole } from "lucide-react";
import type { PageGroup } from "@/lib/page-access";

type Props = {
  id: string;
  self: boolean;
  updatedAt: string;
  groups: PageGroup[];
  initial: string[];
};

export function AccountPermissions({ id, self, updatedAt, groups, initial }: Props) {
  const router = useRouter();
  const [selected, setSelected] = useState(() => new Set(initial));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const dirty = selected.size !== initial.length || initial.some(key => !selected.has(key));
  const locked = (key: string) => self && key === "accounts";
  function toggle(keys: string[], checked: boolean) {
    const next = new Set(selected);
    for (const key of keys) {
      if (checked) next.add(key);
      else next.delete(key);
    }
    setSelected(next);
    setError("");
  }
  async function save() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/admin/users/${id}/permissions`, {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ selected: [...selected], updatedAt }),
      });
      if (response.ok) {
        if (self) window.location.replace("/admin/accounts#permissions-saved");
        else router.replace("/admin/accounts#permissions-saved");
        return;
      }
      setError(response.status === 409
        ? "Tài khoản vừa thay đổi. Tải lại trang trước khi lưu."
        : "Không lưu được phân quyền. Vui lòng kiểm tra quyền quản trị và thử lại.");
    } catch {
      setError("Không kết nối được máy chủ. Vui lòng thử lại.");
    }
    setBusy(false);
  }

  const checkbox = "size-4 shrink-0 rounded accent-wewin-accent-blue disabled:cursor-not-allowed";
  return (
    <div className="space-y-4">
      <p className="text-sm leading-6 text-zinc-600">
        Chọn cả trang hoặc từng tab bên trong. Bạn có thể cấp thêm trang ngoài mặc định của vai trò, đội và cơ sở.
        Quyền xem trang không thay đổi quyền sửa dữ liệu hay phạm vi công việc.
        {self && " Bạn cần giữ quyền Tài khoản để quản lý phân quyền."}
      </p>
      <div className="grid items-start gap-4 sm:grid-cols-2">
        {groups.map(group => {
          const available = group.items.filter(item => item.available);
          const keys = available.map(item => item.key).filter(key => !locked(key));
          const count = available.filter(item => selected.has(item.key)).length;
          const nested = group.items.length > 1;
          return (
            <fieldset key={group.href} disabled={busy} className="rounded-xl border border-wewin-border bg-white shadow-sm">
              <legend className="sr-only">{group.label}</legend>
              <div className="flex items-center gap-3 px-4">
                <label className="flex flex-1 items-center gap-3 py-3 font-semibold text-wewin-navy">
                  <input type="checkbox" className={checkbox} disabled={!keys.length}
                    ref={el => { if (el) el.indeterminate = count > 0 && count < available.length; }}
                    checked={count > 0 && count === available.length}
                    onChange={event => toggle(keys, event.target.checked)} />
                  {group.label}
                  {!keys.length ? <LockKeyhole aria-label="Đã khóa" className="ml-auto size-4 text-zinc-400" />
                    : nested && <span className="ml-auto text-xs font-medium text-zinc-500">{count}/{available.length}</span>}
                  {!nested && !!keys.length && !available[0].enabled &&
                    <span className="ml-auto text-xs font-normal text-wewin-accent-blue">Cấp thêm</span>}
                </label>
                {nested && count > 0 && count < available.length &&
                  <button type="button" className="py-2 text-xs font-semibold text-wewin-accent-blue"
                    onClick={() => toggle(keys, false)}>Bỏ chọn</button>}
              </div>
              {nested && <div className="border-t border-wewin-border py-1 pl-5">
                {group.items.map(item => (
                  <label key={item.key} className="flex items-center gap-3 px-4 py-2 text-sm text-zinc-700 has-disabled:text-zinc-400">
                    <input type="checkbox" className={checkbox} disabled={!item.available}
                      checked={selected.has(item.key)} onChange={event => toggle([item.key], event.target.checked)} />
                    {item.label}
                    {!item.available && <LockKeyhole aria-label="Đã khóa" className="ml-auto size-3.5" />}
                    {item.available && !item.enabled && <span className="ml-auto text-xs text-wewin-accent-blue">Cấp thêm</span>}
                  </label>
                ))}
              </div>}
            </fieldset>
          );
        })}
      </div>
      <div className="sticky bottom-2 flex flex-wrap items-center gap-3 rounded-xl border border-wewin-border bg-white p-4 shadow-lg">
        {error && <p role="alert" className="w-full text-sm text-red-700">{error}</p>}
        <span className="mr-auto text-sm text-zinc-600" aria-live="polite">
          {selected.size ? `Đã chọn ${selected.size} mục` : "Tài khoản sẽ không thấy trang nào."}
        </span>
        <button type="button" disabled={busy} className="text-sm font-semibold text-wewin-accent-blue"
          onClick={() => setSelected(new Set(groups.flatMap(g => g.items.filter(i => i.enabled).map(i => i.key))))}>
          Mặc định theo vai trò
        </button>
        <button type="button" disabled={busy || !dirty} onClick={save}
          className="rounded-lg bg-wewin-navy px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
          {busy ? "Đang lưu…" : "Lưu phân quyền"}
        </button>
      </div>
    </div>
  );
}
