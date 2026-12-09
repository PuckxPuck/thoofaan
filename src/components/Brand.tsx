export function Brand() {
  return (
    <span className="flex items-center gap-2 text-ink">
      {/* eslint-disable-next-line @next/next/no-img-element -- static brand asset; Workers has no image optimiser */}
      <img src="/brand/icon-64.png" alt="" width={28} height={28} className="size-7 rounded-[7px]" />
      <span className="text-[17px] font-semibold tracking-[-0.02em]">thoofaan</span>
    </span>
  );
}
