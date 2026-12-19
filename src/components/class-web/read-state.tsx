import { CircleAlert, CircleCheck, Clock3, LoaderCircle, CloudOff } from "lucide-react";
import v from "./view.module.css";
const states = {
  empty: ["Chưa tải dữ liệu lớp", Clock3],
  queued: ["Đang chờ cập nhật", Clock3],
  loading: ["Đang cập nhật", LoaderCircle],
  ready: ["Đã có dữ liệu", CircleCheck],
  stale: ["Dữ liệu cũ", Clock3],
  error: ["Không tải được dữ liệu", CloudOff],
  check: ["Cần kiểm tra", CircleAlert],
} as const;
export function ReadState({ state }: { state: keyof typeof states }) {
  const [label, Icon] = states[state];
  return (
    <span className={v.state} data-state={state}>
      <Icon aria-hidden size={15} />
      {label}
    </span>
  );
}
export function updated(stamp: Date | string | null) {
  if (!stamp) return "";
  const d = new Date(stamp);
  return (
    "Cập nhật lúc " +
    d.toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Ho_Chi_Minh" }) +
    " · " +
    d.toLocaleDateString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" })
  );
}
export function Skeleton({ label }: { label: string }) {
  return (
    <div role="status" aria-busy="true" className={v.loading}>
      {label}
      <i />
      <i />
      <i />
    </div>
  );
}
