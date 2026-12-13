import { MAX_INTEGER } from "@/domain/schemas/common";
import type { Listing } from "@/domain/types/database";

// The Auction lifecycle: every caller that needs to know where an auction is
// (cards, the listing page, routes, finalization, notifications) reads the
// phase from here instead of re-deriving it from stored status, result and
// deadline. See GLOSSARY.md for the phase names.

export type AuctionResult = "SOLD" | "RESERVE_NOT_MET";

type StoredAuction = Pick<Listing,
  "status" | "result" | "auctionStartsAt" | "auctionEndsAt" |
  "startingBid" | "currentBid" | "bidIncrement" | "highestBidderId"
>;

export type BiddingBlock = "missing-schedule" | "not-started" | "unconfigured" | "limit-reached";

export type Bidding =
  | { accepting: true; minimumBid: number; endsAt: Date }
  | { accepting: false; reason: BiddingBlock };

export type AuctionPhase =
  | { phase: "upcoming" }
  | { phase: "open"; bidding: Bidding }
  | { phase: "closing" }
  | { phase: "sold"; price: number | null; buyerId: string | null }
  | { phase: "unsold"; reason: "no-bids" | "reserve-not-met"; highestBid: number | null };

/**
 * The Auction group: where a list files an Auction. Live is Open and Closing,
 * Results is Sold and Unsold. See GLOSSARY.md.
 */
export type AuctionGroup = "upcoming" | "live" | "results";

/**
 * The Auction group of a stored Auction. It reads the stored status alone and
 * never the clock: a Live Auction past its deadline is Closing, still Live.
 */
export function auctionGroup(auction: Pick<Listing, "status">): AuctionGroup {
  switch (auction.status) {
    case "LIVE": return "live";
    case "ENDED": return "results";
    default: return "upcoming";
  }
}

/** Stored statuses in lifecycle order. Live updates never move backwards. */
export const auctionStatusOrder = ["UPCOMING", "LIVE", "ENDED"] as const;

/** A bid inside this window before the deadline resets it to this long after the bid. */
export const EXTENSION_WINDOW_MS = 2 * 60 * 1000;

function validTime(date: Date | null) {
  const time = date?.getTime();
  return time !== undefined && Number.isFinite(time) ? time : null;
}

export function auctionPhase(auction: StoredAuction, now: number): AuctionPhase {
  const { status, result, currentBid, highestBidderId } = auction;
  if (status === "ENDED") {
    if (result === "SOLD") return { phase: "sold", price: currentBid, buyerId: highestBidderId };
    return currentBid === null
      ? { phase: "unsold", reason: "no-bids", highestBid: null }
      : { phase: "unsold", reason: "reserve-not-met", highestBid: currentBid };
  }
  if (status !== "LIVE") return { phase: "upcoming" };

  const startsAt = validTime(auction.auctionStartsAt);
  const endsAt = validTime(auction.auctionEndsAt);
  if (endsAt !== null && now >= endsAt) return { phase: "closing" };
  return { phase: "open", bidding: bidding(auction, startsAt, endsAt, now) };
}

function bidding(auction: StoredAuction, startsAt: number | null, endsAt: number | null, now: number): Bidding {
  const { startingBid, currentBid, bidIncrement } = auction;
  if (startsAt === null || endsAt === null) return { accepting: false, reason: "missing-schedule" };
  if (now < startsAt) return { accepting: false, reason: "not-started" };
  if (startingBid === null || bidIncrement === null) return { accepting: false, reason: "unconfigured" };

  const minimumBid = currentBid === null ? startingBid : currentBid + bidIncrement;
  if (!Number.isSafeInteger(minimumBid) || minimumBid > MAX_INTEGER) return { accepting: false, reason: "limit-reached" };
  return { accepting: true, minimumBid, endsAt: new Date(endsAt) };
}

/** True once a live auction's deadline has passed and it awaits Finalization. */
export function isDue<T extends Pick<Listing, "status" | "auctionEndsAt">>(
  auction: T,
  now: Date
): auction is T & { auctionEndsAt: Date } {
  return auction.status === "LIVE" && auction.auctionEndsAt !== null && auction.auctionEndsAt <= now;
}

/** Only an accepted bid can meet a Reserve. A no-reserve Auction never has one to meet. */
export function isReserveMet(currentBid: number | null, reservePrice: number | null) {
  return reservePrice !== null && currentBid !== null && currentBid >= reservePrice;
}

/** The Result an auction settles to when it is finalized. */
export function settle(currentBid: number | null, reservePrice: number | null): AuctionResult {
  return currentBid !== null && (reservePrice === null || isReserveMet(currentBid, reservePrice))
    ? "SOLD"
    : "RESERVE_NOT_MET";
}

/** The deadline after a bid at `bidTime`, applying the Extension rule. */
export function extendedDeadline(endsAt: Date, bidTime: Date) {
  const extended = endsAt.getTime() - bidTime.getTime() <= EXTENSION_WINDOW_MS;
  return { extended, endsAt: extended ? new Date(bidTime.getTime() + EXTENSION_WINDOW_MS) : endsAt };
}

/**
 * The price an auction shows and what to call it. It depends only on stored
 * state: the auction display module uses it for every view, and server pages
 * without a clock (the seller profile) use it directly.
 */
export function auctionPrice(auction: Pick<Listing, "status" | "result" | "startingBid" | "currentBid">) {
  const { status, result, startingBid, currentBid } = auction;
  if (status === "ENDED") {
    if (result === "SOLD") return { label: "Sold for", amount: currentBid };
    return currentBid === null ? { label: "No bids", amount: null } : { label: "Highest bid", amount: currentBid };
  }
  if (status === "LIVE" && currentBid !== null) return { label: "Current bid", amount: currentBid };
  return { label: "Starting bid", amount: startingBid };
}
