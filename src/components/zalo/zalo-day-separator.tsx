/** Centered date chip used between messages, matching Zalo's light chat. */
export function ZaloDaySeparator({ label }: { label: string }) {
  return (
    <div className="flex justify-center py-2" role="separator" aria-label={label}>
      <span className="rounded-full bg-[#dfe3e8] px-2.5 py-[3px] text-[12px] leading-[18px] text-[#4f5e73]">
        {label}
      </span>
    </div>
  );
}
