"use client";

import { useEffect, useRef } from "react";
import clsx from "clsx";
import Link from "next/link";
import { FaHashtag, FaRegCommentAlt } from "react-icons/fa";
import { GoStar, GoStarFill } from "react-icons/go";
import { useAuctionView } from "@/app/context/AuctionContext";
import NoReserveBadge from "@/app/components/NoReserveBadge";
import InfoTooltip from "@/app/components/InfoTooltip";
import useWatchlist from "@/app/hooks/useWatchlist";
import { formatCount, formatPrice } from "@/domain/utils/format";
import ProgressBar from "./ProgressBar";

const focusRing = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400";
const countLink = `flex items-center gap-1.5 tabular-nums hover:text-white ${focusRing}`;
const primaryAction = `rounded-xl bg-amber-400 px-4 py-3 text-center text-sm font-bold text-slate-950 transition hover:bg-amber-300 disabled:opacity-50 ${focusRing}`;

/**
 * The listing page's one Auction status bar: sticky at the bottom of the
 * viewport, full width on small screens and as wide as the main column on
 * large ones.
 */
export default function AuctionBar() {
  const { listing, bids, comments, remainingMs, timeLeft, viewerId, display, finalization } = useAuctionView();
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
  const { headline, price, result, action, message } = display;
  const live = display.group === "live";
  const ended = display.group === "results";
  const countdown = display.timer === "countdown";
  const amountLabel = price.amount !== null ? formatPrice(price.amount) : null;
  const announcedPrice = amountLabel ? ` ${price.label} ${amountLabel}.` : ended ? "" : " Bid amount to be announced.";
  const link = action === "place-bid" ? "Place a Bid" : action === "view-bids" ? "View Bids" : null;

  return (
    <section ref={bar} aria-label="Auction status" className="pointer-events-none sticky bottom-0 z-40">
      <p role="status" aria-atomic="true" className="sr-only">
        {`${headline}.${announcedPrice}${result ? ` ${result}.` : ""}`}
      </p>
      <div className="mx-auto max-w-6xl lg:grid lg:grid-cols-[minmax(0,1fr)_340px] lg:gap-6 lg:px-8">
        <div className="pointer-events-auto border-t border-white/10 bg-slate-950 text-white shadow-[0_-4px_20px_rgba(2,6,23,0.15)] lg:rounded-t-2xl lg:border-x">
          {live && <ProgressBar remainingMs={remainingMs} timeLeft={timeLeft} />}
          <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] sm:px-6">
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className={clsx("rounded-full px-2.5 py-0.5 text-xs font-bold", display.tone === "live" ? "bg-amber-400 text-slate-950" : "bg-white/10 text-slate-200")}>
                  {countdown && <span aria-hidden="true">● </span>}{headline}
                </span>
                {display.noReserveNote ? (
                  <InfoTooltip
                    size="inline"
                    placement="above"
                    className="items-center !gap-1"
                    label="About no reserve"
                    heading={<NoReserveBadge isNoReserve={listing.isNoReserve} />}
                    info={display.noReserveNote}
                  />
                ) : (
                  <NoReserveBadge isNoReserve={listing.isNoReserve} />
                )}
              </div>
              <div className="flex flex-wrap items-baseline gap-x-2">
                <p className="text-xs text-slate-400">{price.label}</p>
                <p className="text-xl font-bold tracking-tight tabular-nums sm:text-2xl">{amountLabel ?? (ended ? "—" : "To be announced")}</p>
              </div>
              {(result || countdown) && (
                <p className="text-xs tabular-nums text-amber-400">{result ?? `Time left: ${timeLeft || "Syncing…"}`}</p>
              )}
              {message && <p className="text-xs leading-5 text-slate-300">{message}</p>}
              <div className="flex flex-wrap gap-4 pt-1 text-xs text-slate-400">
                {display.group !== "upcoming" && <Link href="#bids" className={countLink}><FaHashtag aria-hidden="true" />{formatCount(bids.length, "bid")}</Link>}
                <Link href="#comments" className={countLink}><FaRegCommentAlt aria-hidden="true" />{formatCount(comments.length, "comment")}</Link>
              </div>
            </div>
            <div className="flex items-center gap-2">
              {!owner && !ended && (
                <button type="button" onClick={toggle} aria-pressed={watching} aria-label="Watch this auction"
                  className={`rounded-lg p-2 text-2xl text-amber-400 hover:bg-white/10 disabled:opacity-50 ${focusRing}`}>
                  {watching ? <GoStarFill aria-hidden="true" /> : <GoStar aria-hidden="true" />}
                </button>
              )}
              {action === "retry-finalization" ? (
                <button type="button" className={primaryAction} onClick={finalization.retry} disabled={finalization.finalizing}>
                  {finalization.finalizing ? "Finalizing Auction…" : "Retry Finalization"}
                </button>
              ) : link ? (
                <Link href="#bids" className={primaryAction}>{link}</Link>
              ) : null}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
