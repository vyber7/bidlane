"use client";

import LocalTime from "@/app/components/LocalTime";
import Image from "next/image";
import Link from "next/link";
import { CldImage } from "next-cloudinary";
import { useSearchParams } from "next/navigation";
import {
  FiArrowUpRight,
  FiAward,
  FiCheckCircle,
  FiClock,
  FiTrendingUp,
} from "react-icons/fi";
import { useMemo, useState } from "react";
import type { AuctionBid, BidStanding } from "@/domain/types/account";
import { listingTitle, DEFAULT_VEHICLE_IMAGE } from "@/domain/listing/listing-display";
import { formatAmount, formatPrice, formatCount } from "@/domain/utils/format";
import AccountTabs, { updateAccountUrl } from "./AccountTabs";
import { useAuctionViews } from "@/app/hooks/useAuction";
import { bidStanding } from "@/domain/account/bid-summaries";

type Tab = "active" | "wins" | "past";

/** A row as shown: the bidder's history, the Auction view and the standing derived from it. */
type Row = AuctionBid & BidStanding;

const BidsAndWinsDashboard = ({ bids: loaded, currentUserId }: { bids: AuctionBid[]; currentUserId: string }) => {
  // Each row follows its Auction's Real-time updates, so an Auction that is
  // finalized while the page is open moves to Wins or Past Bids.
  // Standing is derived only here, from the Auction view, on first render and
  // after every update alike.
  const auctions = useMemo(() => loaded.map((bid) => bid.auction), [loaded]);
  const fileAuction = useAuctionViews(auctions);
  // Read once at mount: a row's group does not depend on the clock (an open
  // and a Closing Auction are both filed under Live), so this need not tick.
  const [now] = useState(() => Date.now());
  const bids = loaded.map((bid): Row => {
    const { listing } = fileAuction(bid.auction);
    return { ...bid, auction: listing, ...bidStanding(listing, currentUserId, now) };
  });
  const active = bids.filter((bid) => bid.group === "live");
  const wins = bids.filter((bid) => bid.completionHref !== null);
  const past = bids.filter((bid) => bid.group === "results" && bid.completionHref === null);
  const requestedTab = useSearchParams().get("tab");
  const tab = requestedTab === "active" || requestedTab === "wins" || requestedTab === "past"
    ? requestedTab
    : active.length ? "active" : wins.length ? "wins" : "past";

  const tabs: { id: Tab; label: string; count: number }[] = [
    { id: "active", label: "Active Bids", count: active.length },
    { id: "wins", label: "Wins", count: wins.length },
    { id: "past", label: "Past Bids", count: past.length },
  ];

  const visible = tab === "active" ? active : tab === "wins" ? wins : past;
  const leading = active.filter((bid) => bid.isHighestBidder).length;
  const totalWon = wins.reduce((sum, bid) => sum + (bid.currentBid ?? 0), 0);

  return (
    <section className="overflow-hidden rounded-md bg-white shadow-md shadow-gray-400">
      <div className="border-b border-gray-200 px-5 py-5 sm:px-6">
        <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-end">
          <div>
            <p className="mb-1 text-xs font-bold uppercase tracking-[0.18em] text-gray-500">
              Auction activity
            </p>
            <h2 className="text-2xl font-bold text-gray-950">Bids &amp; Wins</h2>
            <p className="mt-1 text-sm text-gray-500">
              Follow every vehicle you bid on, from first bid to final result.
            </p>
          </div>
          <Link
            href="/?status=live#auctions"
            className="inline-flex w-fit items-center gap-1 text-sm font-bold text-gray-900 hover:underline"
          >
            Browse Auctions <FiArrowUpRight aria-hidden="true" />
          </Link>
        </div>
      </div>

      <div className="grid grid-cols-3 border-b border-gray-200 bg-gray-50">
        <Stat icon={<FiTrendingUp />} label="Active" value={formatAmount(active.length)} />
        <Stat icon={<FiCheckCircle />} label="Leading" value={formatAmount(leading)} />
        <Stat icon={<FiAward />} label="Won value" value={formatPrice(totalWon)} />
      </div>

      <AccountTabs<Tab>
        label="Bid activity"
        tabs={tabs}
        selected={tab}
        onChange={(nextTab) => {
          if (nextTab !== tab) updateAccountUrl({ tab: nextTab });
        }}
      >
        {visible.length ? (
          <ul className="divide-y divide-gray-200">
            {visible.map((bid) => (
              <BidRow key={bid.auction.id} bid={bid} tab={tab} />
            ))}
          </ul>
        ) : (
          <EmptyTab tab={tab} />
        )}
      </AccountTabs>
    </section>
  );
};

const Stat = ({
  icon,
  label,
  value,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
}) => (
      <div className="border-r border-gray-200 px-3 py-4 last:border-r-0 sm:px-6">
    <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-gray-500">
      <span aria-hidden="true" className="hidden text-base sm:inline">{icon}</span>
      {label}
    </div>
    <p className="mt-1 truncate text-xl font-bold tabular-nums text-gray-950 sm:text-2xl">{value}</p>
  </div>
);

const BidRow = ({ bid, tab }: { bid: Row; tab: Tab }) => {
  const { auction } = bid;
  const title = listingTitle(auction);
  const status =
    tab === "wins"
      ? { label: "Won", classes: "bg-emerald-50 text-emerald-700" }
      : tab === "active" && bid.isHighestBidder
        ? { label: "Leading", classes: "bg-emerald-50 text-emerald-700" }
        : tab === "active"
          ? { label: "Outbid", classes: "bg-amber-50 text-amber-700" }
          : { label: "Ended", classes: "bg-gray-100 text-gray-600" };

  return (
    <li className="p-4 transition-colors hover:bg-gray-50 [content-visibility:auto] [contain-intrinsic-size:auto_24rem] sm:p-5 sm:[contain-intrinsic-size:auto_13rem]">
      <div className="flex flex-col gap-4 sm:flex-row">
        <Link
          href={`/listing/${auction.id}`}
          className="relative h-44 w-full shrink-0 overflow-hidden rounded-md bg-gray-100 sm:h-28 sm:w-44"
        >
          {auction.coverImage ? (
            <CldImage
              src={auction.coverImage}
              alt={title}
              fill
              sizes="(min-width: 640px) 176px, calc(100vw - 48px)"
              crop="fill"
              className="object-cover hover:opacity-90 motion-safe:transition-transform motion-safe:duration-300 motion-safe:hover:scale-105"
            />
          ) : (
            <Image
              src={DEFAULT_VEHICLE_IMAGE}
              alt={title}
              fill
              sizes="(min-width: 640px) 176px, calc(100vw - 48px)"
              className="object-cover"
            />
          )}
        </Link>

        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <Link href={`/listing/${auction.id}`} className="hover:underline">
                <h3 className="truncate text-lg font-bold text-gray-950">
                  {title}
                </h3>
              </Link>
              <p className="truncate text-sm text-gray-500">{auction.location}</p>
            </div>
            <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${status.classes}`}>
              {status.label}
            </span>
          </div>

          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
            <BidDetail label="Your top bid" value={formatPrice(bid.highestBid)} />
            <BidDetail
              label={tab === "wins" ? "Winning bid" : "Current bid"}
              value={formatPrice(bid.currentBid ?? bid.highestBid)}
            />
            <BidDetail
              label={tab === "active" ? "Auction ends" : "Last bid"}
              value={<LocalTime date={tab === "active" && bid.auctionEndsAt ? bid.auctionEndsAt : bid.lastBidAt} format="date" />}
              className="col-span-2 sm:col-span-1"
            />
          </div>

          <div className="mt-4 flex items-center justify-between border-t border-gray-100 pt-3">
            <span className="flex items-center gap-1.5 text-xs text-gray-500">
              <FiClock aria-hidden="true" /> {formatCount(bid.bidCount, "bid")} placed
            </span>
            <Link
              href={bid.completionHref ?? `/listing/${auction.id}`}
              className="inline-flex items-center gap-1 text-sm font-bold text-gray-900 hover:underline"
            >
              {bid.completionHref ? "Complete Transaction" : "View Auction"} <FiArrowUpRight aria-hidden="true" />
            </Link>
          </div>
        </div>
      </div>
    </li>
  );
};

const BidDetail = ({
  label,
  value,
  className = "",
}: {
  label: string;
  value: React.ReactNode;
  className?: string;
}) => (
  <div className={className}>
    <p className="text-xs text-gray-500">{label}</p>
    <p className="mt-0.5 text-sm font-bold tabular-nums text-gray-950">{value}</p>
  </div>
);

const EmptyTab = ({ tab }: { tab: Tab }) => {
  const copy = {
    active: {
      title: "No Active Bids",
      body: "When you place a bid on a live auction, you can track it here.",
    },
    wins: {
      title: "No Wins Yet",
      body: "Your winning auctions will appear here after the hammer falls.",
    },
    past: {
      title: "No Past Bids",
      body: "Completed auctions you participated in will be kept here.",
    },
  }[tab];

  return (
    <div className="flex flex-col items-center px-6 py-16 text-center">
      <div aria-hidden="true" className="mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-gray-100 text-xl text-gray-700">
        {tab === "wins" ? <FiAward /> : <FiTrendingUp />}
      </div>
      <h3 className="text-lg font-bold text-gray-950">{copy.title}</h3>
      <p className="mt-1 max-w-sm text-sm text-gray-500">{copy.body}</p>
      <Link
        href="/?status=live#auctions"
        className="mt-5 rounded-md bg-gray-900 px-4 py-2.5 text-sm font-bold text-white transition hover:bg-gray-700"
      >
        Browse Live Auctions
      </Link>
    </div>
  );
};

export default BidsAndWinsDashboard;
