"use client";

import { useEffect, useRef } from "react";
import clsx from "clsx";
import Link from "next/link";
import { FiMessageSquare } from "react-icons/fi";
import { LuGavel } from "react-icons/lu";
import { GoStar, GoStarFill } from "react-icons/go";
import { useAuctionView } from "@/app/context/AuctionContext";
import InfoTooltip from "@/app/components/InfoTooltip";
import useWatchlist from "@/app/hooks/useWatchlist";
import { formatCount, formatPrice } from "@/domain/utils/format";
import ProgressBar from "./ProgressBar";

const focusRing = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400";
const primaryAction = `rounded-xl bg-amber-400 px-3 py-3 sm:px-5 text-center text-sm font-bold text-slate-950 transition hover:bg-amber-300 disabled:opacity-50 ${focusRing}`;

const compactCount = new Intl.NumberFormat("en-US", { notation: "compact" });

function ActivityLink({ count, kind }: { count: number; kind: "bid" | "comment" }) {
  const Icon = kind === "bid" ? LuGavel : FiMessageSquare;
  const label = formatCount(count, kind);
  return (
    <Link href={`#${kind}s`} aria-label={label} className={`flex min-h-6 items-center gap-0.5 tabular-nums hover:text-white sm:gap-1.5 ${focusRing}`}>
      <Icon aria-hidden="true" className="size-3.5" />
      <span className="[@container(min-width:28rem)]:hidden">{compactCount.format(count)}</span>
      <span className="hidden [@container(min-width:28rem)]:inline">{label}</span>
    </Link>
  );
}

/**
 * The listing page's one Auction status bar: sticky at the bottom of the
 * viewport, full width on small screens and as wide as the main column on
 * large ones.
 */
export default function AuctionBar({ restricted = false }: { restricted?: boolean }) {
  const { listing, bids, comments, remainingMs, timeLeft, openingLabel, viewerId, phase, display, finalization } = useAuctionView();
  const { watching, toggle } = useWatchlist({ listing, userId: viewerId });
  const bar = useRef<HTMLElement>(null);

  // Keep focused elements and anchor targets clear of the sticky bar: the
  // document's bottom scroll padding reads its measured height.
  useEffect(() => {
    const element = bar.current;
    if (!element) return;
    const root = document.documentElement;
    const publish = () => root.style.setProperty("--auction-bar-height", `${element.offsetHeight}px`);
    publish();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(publish);
    observer?.observe(element);
    return () => {
      observer?.disconnect();
      root.style.removeProperty("--auction-bar-height");
    };
  }, []);

  const owner = viewerId === listing.userId;
  const { headline, price, result, action, message, reserve } = display;
  const live = display.group === "live";
  const ended = display.group === "results";
  const countdown = display.timer === "countdown";
  const amountLabel = price.amount !== null ? formatPrice(price.amount) : null;
  const announcedPrice = amountLabel ? ` ${price.label} ${amountLabel}.` : ended ? "" : " Bid amount to be announced.";
  const blocked = countdown && phase !== null && action === null;
  const guidance = display.group === "upcoming" || (countdown && (owner || blocked)) ? message : null;
  const detail = openingLabel ?? (countdown && timeLeft ? `Time left: ${timeLeft}` : result ?? (guidance ? null : message));
  const longPrice = price.amount !== null && price.amount >= 1_000_000;
  const status = (
    <span className={clsx("flex items-center gap-1 font-semibold", display.tone === "live" && "text-amber-400")}>
      {countdown && !blocked && <span aria-hidden="true" className="text-[10px]">●</span>}
      {blocked ? "No bidding" : countdown ? "Live" : headline}
    </span>
  );

  return (
    <section ref={bar} aria-label="Auction status" className="pointer-events-none sticky bottom-0 z-40">
      <p role="status" aria-atomic="true" className="sr-only">
        {`${headline}.${announcedPrice}${result ? ` ${result}.` : ""}`}
      </p>
      <div className="mx-auto max-w-6xl lg:grid lg:grid-cols-[minmax(0,1fr)_340px] lg:gap-6 lg:px-8">
        <div className="pointer-events-auto border-t border-white/10 bg-slate-950 text-white shadow-[0_-4px_20px_rgba(2,6,23,0.15)] lg:rounded-t-2xl lg:border-x">
          {live && (
            <div className="lg:mx-4">
              <ProgressBar remainingMs={remainingMs} timeLeft={timeLeft} />
            </div>
          )}
          <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 whitespace-nowrap text-xs sm:gap-x-4
            px-3 pt-2 pb-[calc(0.625rem+env(safe-area-inset-bottom))] min-[360px]:px-4 sm:px-5 sm:pt-3 sm:pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
            <div className="col-span-2 flex items-center justify-between gap-1 [container-type:inline-size] sm:col-span-1">
              <div className="flex items-center gap-1 min-[360px]:gap-2 sm:gap-3">
                {guidance ? (
                  <InfoTooltip
                    size="inline"
                    placement="above"
                    className="items-center !gap-0 [&>p]:w-60 [&>p]:whitespace-normal"
                    label={blocked ? "About bidding availability" : "About this auction"}
                    heading={status}
                    info={guidance}
                  />
                ) : status}
                {reserve && (
                  <InfoTooltip
                    size="inline"
                    placement="above"
                    className="items-center !gap-0 border-l border-white/20 pl-1 text-slate-300 min-[360px]:pl-2 sm:pl-3 [&>p]:w-40 [&>p]:whitespace-normal"
                    label={`About ${reserve.label.toLowerCase()}`}
                    heading={<span>{reserve.label}</span>}
                    info={reserve.note}
                  />
                )}
              </div>
              <div className="flex items-center gap-1 text-slate-300 min-[360px]:gap-3 sm:gap-4">
                {display.group !== "upcoming" && <ActivityLink kind="bid" count={bids.length} />}
                <ActivityLink kind="comment" count={comments.length} />
              </div>
            </div>
            <div className="flex flex-col gap-y-0.5 sm:flex-row sm:flex-wrap sm:items-baseline sm:justify-between sm:gap-x-3">
              <div className="flex items-baseline gap-2">
                <span className={clsx("text-slate-300", amountLabel && "order-last", longPrice && "max-[439px]:sr-only")}>{price.label}</span>
                <span className={clsx("font-bold tracking-tight tabular-nums", amountLabel ? "text-xl sm:text-2xl" : "text-sm")}>
                  {amountLabel ?? (ended ? "—" : "To be announced")}
                </span>
              </div>
              {detail && <p className="font-semibold tabular-nums text-amber-400 sm:text-sm">{detail}</p>}
            </div>
            <div className="flex items-center gap-1 sm:col-start-2 sm:row-start-1 sm:row-span-2 sm:gap-2">
              {!owner && !ended && (
                <button type="button" onClick={toggle} aria-pressed={watching} aria-label="Watch this auction"
                  className={`rounded-lg p-2 text-2xl text-amber-400 hover:bg-white/10 disabled:opacity-50 ${focusRing}`}>
                  {watching ? <GoStarFill aria-hidden="true" /> : <GoStar aria-hidden="true" />}
                </button>
              )}
              {action === "retry-finalization" ? (
                <button type="button" className={primaryAction} onClick={finalization.retry} disabled={finalization.finalizing}>
                  <span className="sm:hidden" aria-hidden="true">{finalization.finalizing ? "Finalizing…" : "Retry"}</span>
                  <span className="max-sm:sr-only">{finalization.finalizing ? "Finalizing Auction…" : "Retry Finalization"}</span>
                </button>
              ) : action === "place-bid" && restricted ? (
                <Link href="#bids" className={primaryAction}>Bidding Restricted</Link>
              ) : action === "place-bid" ? (
                <Link href="#bids" className={primaryAction}><span className="max-[359px]:sr-only">Place a</span> Bid</Link>
              ) : action === "view-bids" ? (
                <Link href="#bids" className={primaryAction}>View Bids</Link>
              ) : null}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
