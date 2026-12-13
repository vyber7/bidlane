import type { AuctionDisplay } from "@/domain/auction/auction-display";

export default function ReserveBadge({ reserve, compact = false }: {
  reserve: AuctionDisplay["reserve"];
  compact?: boolean;
}) {
  if (!reserve) return null;

  return (
    <span className={`pointer-events-none absolute rounded-full bg-amber-400 font-bold text-slate-950 ${compact
      ? "left-1/2 top-1 -translate-x-1/2 whitespace-nowrap px-1.5 py-0.5 text-[10px] leading-3"
      : "left-3 top-3 px-2.5 py-1 text-xs leading-4"}`}>
      {reserve.label}
    </span>
  );
}
