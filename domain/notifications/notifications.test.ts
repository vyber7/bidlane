import { describe, expect, it } from "vitest";
import {
  makeBid,
  makeComment,
  makeListing,
  auctionNow,
} from "@/app/test/auction-fixtures";
import {
  auctionLiveNotifications,
  auctionResultNotifications,
  commentNotifications,
  emailedAs,
  emailPolicy,
  endingSoonNotifications,
  outbidNotifications,
  policiesByKind,
  type NotificationDraft,
} from "./notifications";

describe("notification events", () => {
  it("alerts only the displaced bidder, without a self-outbid or first-bid alert", () => {
    const bid = { ...makeBid(), createdAt: auctionNow };
    expect(outbidNotifications(makeListing(), bid)).toEqual([]);
    expect(
      outbidNotifications(makeListing({ highestBidderId: bid.userId }), bid),
    ).toEqual([]);
    expect(
      outbidNotifications(makeListing({ highestBidderId: "previous" }), bid),
    ).toEqual([
      expect.objectContaining({
        userId: "previous",
        eventKey: "outbid:bid-1",
        title: "You’ve been outbid",
        tone: "warning",
        createdAt: auctionNow,
      }),
    ]);
    expect(
      outbidNotifications(makeListing({ highestBidderId: "previous" }), {
        ...bid,
        id: "bid-2",
      })[0].eventKey,
    ).toBe("outbid:bid-2");
  });

  it("records the winner, seller, and other bidders once each with the actual closing time", () => {
    const listing = makeListing({
      biddersIds: ["buyer", "loser", "loser", "seller"],
      highestBidderId: "buyer",
    });
    const items = auctionResultNotifications(listing, "SOLD", auctionNow);
    expect(items.map((item) => item.userId)).toEqual([
      "seller",
      "buyer",
      "loser",
    ]);
    expect(items[0]).toMatchObject({
      title: "Your vehicle sold",
      actionLabel: "Contact buyer",
      href: `/account/shipments#transaction-${listing.id}`,
    });
    expect(items[1]).toMatchObject({
      title: "You won the auction",
      actionLabel: "Contact seller",
      href: `/account/shipments#transaction-${listing.id}`,
      tone: "success",
    });
    expect(items[2]).toMatchObject({ title: "Auction ended", tone: "neutral" });
    expect(
      items.every(
        (item) =>
          item.createdAt === auctionNow &&
          item.eventKey === `auction-ended:${listing.id}`,
      ),
    ).toBe(true);
  });

  it("never claims a winner or sale when the reserve was not met", () => {
    const items = auctionResultNotifications(
      makeListing({ highestBidderId: "buyer" }),
      "RESERVE_NOT_MET",
      auctionNow,
    );
    expect(items.map((item) => item.title)).toEqual([
      "Your auction ended",
      "Auction ended",
    ]);
    expect(items.every((item) => item.tone === "neutral")).toBe(true);
    expect(
      auctionResultNotifications(makeListing(), "RESERVE_NOT_MET", auctionNow),
    ).toHaveLength(1);
  });

  it("preserves watched-auction and buyer-question alerts without notifying the actor", () => {
    const listing = makeListing({
      watchersIds: ["watcher", "watcher", "seller"],
    });
    expect(auctionLiveNotifications(listing, auctionNow)).toEqual([
      expect.objectContaining({
        userId: "watcher",
        eventKey: `auction-live:${listing.id}`,
      }),
    ]);
    const comment = {
      ...makeComment(),
      createdAt: auctionNow,
      body: "x".repeat(101),
    };
    expect(commentNotifications(listing, comment, "seller")).toEqual([]);
    expect(commentNotifications(listing, comment, "buyer")[0]).toMatchObject({
      userId: "seller",
      eventKey: "comment:comment-1",
      message: `Buyer commented on your 2020 Porsche 911: “${"x".repeat(100)}…”`,
    });
  });
});

describe("notification email policies", () => {
  const ended = { status: "ENDED" as const, result: "SOLD" as const, highestBidderId: "winner" };
  const outbid = outbidNotifications(makeListing({ highestBidderId: "buyer" }), {
    id: "bid-1",
    userId: "rival",
    createdAt: auctionNow,
  })[0];
  const endingSoon = endingSoonNotifications(makeListing({ watchersIds: ["watcher"] }), auctionNow)[0];

  it("looks up the policy that each emailable builder's Notification kind owns", () => {
    expect(emailPolicy(outbid.kind)).toMatchObject({ preference: "outbidEmailsEnabled", namespace: "outbid" });
    expect(emailPolicy(endingSoon.kind)).toMatchObject({ preference: "endingSoonEmailsEnabled", namespace: "ending-soon" });
    expect(emailPolicy("comment")).toBeNull();
  });

  it("refuses two email policies that share a kind", () => {
    const policy = emailPolicy("auction")!;
    expect(() => policiesByKind([policy, { ...policy, namespace: "auction-live" }])).toThrow("auction");
  });

  it("makes a builder name its email policy to become emailable", () => {
    // @ts-expect-error -- a plain Listing id would leave the policy to whichever one owns the kind
    const draft: NotificationDraft = { ...outbid, emailListingId: "abcdef0123456789abcdef01" };
    // @ts-expect-error -- "auction-live" has no email policy
    expect(() => emailedAs("auctionLive", makeListing())).toThrow();
    expect(draft.kind).toBe("bid");
  });

  const first = { userId: "buyer", read: false, retry: false };
  const retry = { ...first, retry: true };

  it("keeps an outbid email relevant only while the Auction is Open and the recipient is not leading", () => {
    const policy = emailPolicy(outbid.kind)!;
    const now = auctionNow;
    expect(policy.isRelevant(makeListing({ highestBidderId: "rival" }), first, now)).toBe(true);
    expect(policy.isRelevant(makeListing({ highestBidderId: "buyer" }), first, now)).toBe(false);
    expect(policy.isRelevant(makeListing({ highestBidderId: "rival" }), { ...first, read: true }, now)).toBe(false);
    for (const attempt of [first, retry]) {
      expect(policy.isRelevant(makeListing({ auctionEndsAt: now }), attempt, now)).toBe(false);
      expect(policy.isRelevant(makeListing(ended), attempt, now)).toBe(false);
      expect(policy.isRelevant(makeListing({ status: "UPCOMING" }), attempt, now)).toBe(false);
    }
  });

  it("retries an outbid email whose provider may have accepted it, whatever the recipient did since", () => {
    const policy = emailPolicy(outbid.kind)!;
    expect(policy.isRelevant(makeListing({ highestBidderId: "buyer" }), { ...retry, read: true }, auctionNow)).toBe(true);
  });

  it("keeps an ending-soon email relevant while unread and the Auction is Open, for the audience its builder chose", () => {
    const policy = emailPolicy(endingSoon.kind)!;
    const now = auctionNow;
    for (const attempt of [first, retry]) {
      expect(policy.isRelevant(makeListing(), attempt, now)).toBe(true);
      expect(policy.isRelevant(makeListing({ highestBidderId: "buyer" }), attempt, now)).toBe(true);
      expect(policy.isRelevant(makeListing(), { ...attempt, read: true }, now)).toBe(false);
      expect(policy.isRelevant(makeListing({ auctionEndsAt: now }), attempt, now)).toBe(false);
      expect(policy.isRelevant(makeListing(ended), attempt, now)).toBe(false);
    }
  });

  it("builds each kind's email for its recipient", () => {
    const delivery = { from: "alerts@example.com", origin: "https://bidlane.example", to: "buyer@example.com" };
    expect(emailPolicy(outbid.kind)!.email(makeListing(), delivery)).toMatchObject({
      from: "alerts@example.com",
      to: ["buyer@example.com"],
      subject: "You’ve been outbid — 2020 Porsche 911",
    });
    expect(emailPolicy(endingSoon.kind)!.email(makeListing(), delivery).subject).toBe(
      "Auction ending soon — 2020 Porsche 911",
    );
  });
});
