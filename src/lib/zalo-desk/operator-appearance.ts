export const DESK_OPERATOR_COLORS = {
  sky: { name: "Xanh dương", bubble: "border-sky-200 bg-sky-50", label: "bg-sky-100 text-sky-800", swatch: "bg-sky-500" },
  emerald: { name: "Xanh lá", bubble: "border-emerald-200 bg-emerald-50", label: "bg-emerald-100 text-emerald-800", swatch: "bg-emerald-500" },
  violet: { name: "Tím", bubble: "border-violet-200 bg-violet-50", label: "bg-violet-100 text-violet-800", swatch: "bg-violet-500" },
  amber: { name: "Vàng", bubble: "border-amber-200 bg-amber-50", label: "bg-amber-100 text-amber-900", swatch: "bg-amber-400" },
  rose: { name: "Hồng", bubble: "border-rose-200 bg-rose-50", label: "bg-rose-100 text-rose-800", swatch: "bg-rose-500" },
  teal: { name: "Xanh ngọc", bubble: "border-teal-200 bg-teal-50", label: "bg-teal-100 text-teal-800", swatch: "bg-teal-500" },
  indigo: { name: "Chàm", bubble: "border-indigo-200 bg-indigo-50", label: "bg-indigo-100 text-indigo-800", swatch: "bg-indigo-500" },
  orange: { name: "Cam", bubble: "border-orange-200 bg-orange-50", label: "bg-orange-100 text-orange-900", swatch: "bg-orange-500" },
} as const;

export type DeskOperatorColor = keyof typeof DESK_OPERATOR_COLORS;
export const DESK_OPERATOR_COLOR_OPTIONS = Object.keys(DESK_OPERATOR_COLORS) as DeskOperatorColor[];
export const DESK_OPERATOR_NICKNAME_LIMIT = 100;

export type DeskOperatorDto = { id: string; name: string; color: DeskOperatorColor };

export type DeskOperatorProfileDto = {
  operator: DeskOperatorDto;
  defaultName: string;
  nickname: string | null;
  color: DeskOperatorColor | null;
};

export function defaultDeskOperatorColor(userId: string): DeskOperatorColor {
  let hash = 0;
  for (let i = 0; i < userId.length; i++) {
    hash = Math.imul(hash, 31) + userId.charCodeAt(i);
  }
  return DESK_OPERATOR_COLOR_OPTIONS[(hash >>> 0) % DESK_OPERATOR_COLOR_OPTIONS.length];
}
