"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { LockKeyhole } from "lucide-react";
import { availableWrites, WRITE_ACTIONS, writeKey, type PageGroup } from "@/lib/page-access";

type Props = {
  id: string;
  self: boolean;
  updatedAt: string;
  groups: PageGroup[];
  initial: { pages: string[]; writes: string[] };
};

const columns = ["read", ...WRITE_ACTIONS] as const;
const labels = { read: "Xem", create: "Tạo", update: "Sửa", delete: "Xóa" };

export function AccountPermissions({ id, self, updatedAt, groups, initial }: Props) {
  const router = useRouter();
  const original = [...initial.pages, ...initial.writes];
  const [selected, setSelected] = useState(() => new Set(original));
  const pages = groups.flatMap(group => group.items.map(item => item.key)).filter(key => selected.has(key));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const dirty = selected.size !== original.length || original.some(key => !selected.has(key));
  const locked = (key: string) => self && (key === "accounts" || key === "accounts:update");
  function toggle(keys: string[], checked: boolean) {
    const next = new Set(selected);
    for (const key of keys) {
      if (checked) next.add(key);
      else {
        next.delete(key);
        for (const action of WRITE_ACTIONS) next.delete(writeKey(key, action));
      }
    }
    setSelected(next);
    setError("");
  }
  function reset() {
    const defaults = groups.flatMap(group => group.items.filter(item => item.enabled).map(item => item.key));
    setSelected(new Set([...defaults, ...availableWrites(groups, defaults)]));
    setError("");
  }

  async function save() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/admin/users/${id}/permissions`, {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          selected: pages,
          writes: availableWrites(groups, pages).filter(key => selected.has(key)),
          updatedAt,
        }),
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

  function row(group: PageGroup, item?: PageGroup["items"][number]) {
    const nested = group.items.length > 1;
    const rules = item ? [item] : group.items;
    const name = item ? group.label + " / " + item.label : group.label;
    const count = rules.filter(rule => selected.has(rule.key)).length;
    return (
      <tr key={item?.key ?? group.href}
        className={item ? "border-t border-zinc-100 text-zinc-700 hover:bg-zinc-50" : "border-t border-wewin-border bg-slate-50 text-wewin-navy"}>
        <th scope="row" className={item ? "py-2 pl-5 pr-1 text-left font-normal sm:pl-10" : "py-3 pl-2 pr-1 text-left font-semibold sm:pl-5"}>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            {item?.label ?? group.label}
            {!item && nested && (
              <span className="rounded-full border border-wewin-border bg-white px-2 py-0.5 text-xs font-medium tabular-nums text-zinc-600">
                {count}/{rules.length}
              </span>
            )}
            {rules.length === 1 && !rules[0].enabled && (
              <span className="text-xs font-normal text-wewin-accent-blue">Cấp thêm</span>
            )}
            {rules.length === 1 && locked(rules[0].key) && <LockKeyhole aria-label="Giữ quyền xem và sửa" className="size-4" />}
          </div>
        </th>
        {columns.map(action => {
          const supported = rules.filter(rule => rule.available && (action === "read" || rule.actions.includes(action)));
          if (!supported.length) return <td key={action} className="text-center text-zinc-400" title="Không áp dụng">—</td>;
          const keys = supported.filter(rule => action === "read" || selected.has(rule.key))
            .map(rule => action === "read" ? rule.key : writeKey(rule.key, action));
          const checked = keys.filter(key => selected.has(key)).length;
          const disabled = busy || !keys.length || keys.every(locked);
          const label = labels[action] + " · " + name;
          return (
            <td key={action}>
              <label title={label} className="flex min-h-11 cursor-pointer items-center justify-center has-disabled:cursor-not-allowed">
                <input type="checkbox" aria-label={label} disabled={disabled}
                  className="size-4 cursor-inherit rounded accent-wewin-accent-blue focus-visible:outline-offset-4"
                  ref={el => { if (el) el.indeterminate = checked > 0 && checked < keys.length; }}
                  checked={checked > 0 && checked === keys.length}
                  onChange={event => toggle(keys.filter(key => !locked(key)), event.target.checked)} />
              </label>
            </td>
          );
        })}
      </tr>
    );
  }

  return (
    <div className="space-y-4">
      <div className="space-y-1 text-sm leading-6 text-zinc-600">
        <p>Chọn <strong>Xem</strong> trước khi cấp quyền Tạo, Sửa hoặc Xóa. Bỏ Xem sẽ bỏ cả ba quyền trên dòng đó.</p>
        <p>Ô ở dòng tên nhóm áp dụng cho các tab bên dưới. Dấu “—” là thao tác không áp dụng cho trang hoặc vai trò này.
          Quyền vẫn phụ thuộc vào phân công lớp và nhóm.</p>
        {self && <p>Bạn cần giữ quyền Xem và Sửa tài khoản để tiếp tục quản lý phân quyền.</p>}
      </div>
      <div className="rounded-xl border border-wewin-border bg-white shadow-sm">
        <table className="w-full table-fixed border-separate border-spacing-0 text-sm">
          <caption className="sr-only">Quyền theo trang và tab</caption>
          <thead className="sticky top-16 z-10 bg-wewin-navy text-xs font-semibold text-white sm:text-sm">
            <tr>
              <th scope="col" className="rounded-tl-xl py-3 pl-2 text-left sm:pl-5">Trang / Tab</th>
              {columns.map(action => (
                <th key={action} scope="col" className="w-10 py-3 text-center last:rounded-tr-xl sm:w-[14%]">
                  {labels[action]}
                </th>
              ))}
            </tr>
          </thead>
          {groups.map(group => (
            <tbody key={group.href}>
              {row(group)}
              {group.items.length > 1 && group.items.map(item => row(group, item))}
            </tbody>
          ))}
        </table>
      </div>
      <div className="sticky bottom-2 flex flex-wrap items-center gap-3 rounded-xl border border-wewin-border bg-white p-4 shadow-lg">
        {error && <p role="alert" className="w-full text-sm text-red-700">{error}</p>}
        <span className="mr-auto text-sm text-zinc-600" aria-live="polite">
          {pages.length ? `Đã chọn ${pages.length} mục · ${selected.size - pages.length} quyền thao tác` : "Tài khoản sẽ không thấy trang nào."}
        </span>
        <button type="button" disabled={busy} className="text-sm font-semibold text-wewin-accent-blue"
          onClick={reset}>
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
