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
  notificationEmailVerdict,
  policiesByKind,
  reviewNotifications,
  searchNotification,
  type EmailedListing,
  type NotificationDraft,
} from "./notifications";
import type { NotificationEmail } from "./notification-email";
import { completionReminders, confirmationNotification } from "./completion-notifications";
import { transactionCompletion } from "@/domain/listing/transaction-completion";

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
    expect(items.map((item) => item.emailListingId)).toEqual([listing.id, listing.id, undefined]);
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
    expect(items.filter((item) => item.emailListingId).map((item) => item.userId)).toEqual(["seller"]);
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

  const first = { userId: "buyer", eventKey: outbid.eventKey, read: false, retry: false };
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
    expect(emailPolicy(outbid.kind)!.email(makeListing(), delivery, { ...first, userId: outbid.userId })).toMatchObject({
      from: "alerts@example.com",
      to: ["buyer@example.com"],
      subject: "You’ve been outbid — 2020 Porsche 911",
    });
    expect(emailPolicy(endingSoon.kind)!.email(makeListing(), delivery, { ...first, userId: endingSoon.userId }).subject).toBe(
      "Auction ending soon — 2020 Porsche 911",
    );
  });
});

describe("whether a Notification email is still worth sending", () => {
  const delivery = { from: "alerts@example.com", origin: "https://bidlane.example" };
  const recipient = { email: "buyer@example.com", outbidEmailsEnabled: true, endingSoonEmailsEnabled: true, reviewEmailsEnabled: true, auctionStartEmailsEnabled: false, auctionResultEmailsEnabled: true, savedSearchEmailsEnabled: false, completionEmailsEnabled: false };
  const notification = (overrides: Partial<Parameters<typeof notificationEmailVerdict>[0]> = {}) => ({
    userId: "buyer",
    eventKey: "outbid:bid-1",
    kind: "bid" as const,
    read: false,
    savedEmail: null,
    recipient,
    ...overrides,
  });
  const listing = makeListing({ highestBidderId: "rival" });
  const verdict = (overrides: Partial<Parameters<typeof notificationEmailVerdict>[0]> = {}, emailed: EmailedListing | null = listing) =>
    notificationEmailVerdict(notification(overrides), emailed, delivery, auctionNow);

  it("requires an unread public match and current opt-in on every saved search email attempt", () => {
    const upcoming = makeListing({ status: "UPCOMING", reviewStatus: "APPROVED" });
    const draft = searchNotification(upcoming, "buyer", true, auctionNow);
    const match = { ...draft, savedSearches: [{ query: "porsche 911", noReserve: true }] };
    const enabled = { ...match, recipient: { ...recipient, savedSearchEmailsEnabled: true } };
    expect(verdict(match, upcoming).send).toBe(false);
    const sent = verdict(enabled, upcoming);
    expect(sent.send).toBe(true);
    if (!sent.send) return;
    for (const attempt of [enabled, { ...enabled, savedEmail: sent.email }]) {
      expect(verdict(attempt, listing).send).toBe(true);
      expect(verdict({ ...attempt, read: true }, upcoming).send).toBe(false);
      expect(verdict({ ...attempt, savedSearches: [] }, upcoming).send).toBe(false);
      expect(verdict(attempt, { ...upcoming, reviewStatus: "PENDING" }).send).toBe(false);
      expect(verdict(attempt, { ...upcoming, reservePrice: 1 }).send).toBe(false);
      expect(verdict(attempt, { ...listing, status: "ENDED" }).send).toBe(false);
    }
  });

  it.each([
    ["APPROVED", "Your listing was approved", "Start Auction", "start-auction"],
    ["CHANGES_REQUESTED", "Changes requested", "View Feedback", "listing-review"],
  ] as const)("emails the seller the %s action through sign-in without exposing private feedback", (decision, title, action, section) => {
    const reviewed = makeListing({
      status: "UPCOMING", reviewStatus: decision, reviewRevision: 3,
      reviewNote: "Private feedback", model: "<Coupe>\r\n911",
    });
    const [draft] = reviewNotifications(reviewed, decision, 3, auctionNow);
    const result = verdict({ ...draft, recipient: { ...recipient, email: "seller@example.com" } }, reviewed);
    expect(result.send).toBe(true);
    if (!result.send) return;
    const url = `https://bidlane.example/signin?callbackUrl=${encodeURIComponent(`/listing/${reviewed.id}#${section}`)}`;
    expect(result.namespace).toBe("listing-review");
    expect(result.email.to).toEqual(["seller@example.com"]);
    expect(result.email.subject).toContain(title);
    expect(result.email.subject).not.toMatch(/[\r\n]/);
    expect(result.email.html).toContain("&lt;Coupe&gt;");
    for (const message of [result.email.html, result.email.text]) {
      expect(message).toContain(url);
      expect(message).toContain(action);
      expect(message).not.toContain("Private feedback");
    }
  });

  it("checks the seller, exact decision, revision, phase, read status and preference on every Review attempt", () => {
    const reviewed = makeListing({ status: "UPCOMING", reviewStatus: "APPROVED", reviewRevision: 1 });
    const [draft] = reviewNotifications(reviewed, "APPROVED", 1, auctionNow);
    const saved = { from: delivery.from, to: [recipient.email], subject: "Saved", text: "Saved", html: "Saved" };
    for (const savedEmail of [null, saved]) {
      const attempt = { ...draft, savedEmail };
      expect(verdict(attempt, reviewed)).toMatchObject({ send: true });
      for (const changed of [
        { userId: "other" }, { status: "LIVE" }, { status: "ENDED" },
        { reviewStatus: "PENDING" }, { reviewStatus: "CHANGES_REQUESTED" }, { reviewRevision: 3 },
      ] as const) {
        expect(verdict(attempt, { ...reviewed, ...changed })).toEqual({ send: false, reason: "alert_no_longer_relevant" });
      }
      expect(verdict({ ...attempt, read: true }, reviewed)).toMatchObject({ send: false });
      expect(verdict({ ...attempt, recipient: { ...recipient, reviewEmailsEnabled: false } }, reviewed))
        .toEqual({ send: false, reason: "email_disabled_or_missing" });
    }
  });

  const sold = makeListing({ status: "ENDED", result: "SOLD", highestBidderId: "buyer", currentBid: 12_500 });
  const [sale, win] = auctionResultNotifications(sold, "SOLD", auctionNow);

  it.each([
    { draft: sale, title: "Your vehicle sold", action: "Contact Buyer" },
    { draft: win, title: "You won the auction", action: "Contact Seller" },
  ])("emails the winning price and next steps to the $draft.userId", ({ draft, title, action }) => {
    const email = `${draft.userId}@example.com`;
    const result = verdict({ ...draft, recipient: { ...recipient, email, endingSoonEmailsEnabled: false } }, sold);
    expect(result).toMatchObject({ send: true, namespace: "auction-result", email: { to: [email], subject: `${title} — 2020 Porsche 911` } });
    if (!result.send) return;
    for (const message of [result.email.html, result.email.text]) {
      expect(message).toContain("$12,500");
      expect(message).toContain(action);
      expect(message).toContain(`https://bidlane.example/signin?callbackUrl=${encodeURIComponent(draft.href)}`);
      expect(message).toContain("https://bidlane.example/account/notifications");
    }
  });

  it.each([sale, win])("links $userId to a Failed handoff without requesting payment in a delayed Result email", (draft) => {
    const result = verdict(draft, { ...sold, handoffFailedAt: auctionNow });
    expect(result.send).toBe(true);
    if (!result.send) return;
    expect(result.email.text).toContain(encodeURIComponent(draft.href));
    expect(result.email.text).not.toMatch(/arrange payment|Contact Buyer|Contact Seller/i);
  });

  it("offers no private handoff when a Sold Auction has no distinct buyer", () => {
    const listing = { ...sold, highestBidderId: sold.userId };
    const drafts = auctionResultNotifications(listing, "SOLD", auctionNow);
    expect(drafts).toHaveLength(1);
    const result = verdict(drafts[0], listing);
    expect(result.send).toBe(true);
    if (!result.send) return;
    expect(result.email.text).toContain(`View Result: https://bidlane.example/listing/${listing.id}`);
    expect(result.email.text).not.toMatch(/Contact buyer|transaction-/i);
  });

  it.each([
    [null, "received no bids"],
    [12_500, "highest bid of $12,500 didn’t meet your reserve"],
  ] as const)("explains an Unsold Result to the seller with a highest bid of %s", (currentBid, reason) => {
    const unsold = { ...sold, result: "RESERVE_NOT_MET" as const, currentBid, highestBidderId: currentBid ? "buyer" : null };
    const [draft] = auctionResultNotifications(unsold, unsold.result, auctionNow);
    const result = verdict(draft, unsold);
    expect(result.send).toBe(true);
    if (!result.send) return;
    for (const message of [result.email.html, result.email.text]) {
      expect(message).toContain(reason);
      expect(message).toContain(`https://bidlane.example/listing/${unsold.id}`);
      expect(message).not.toMatch(/Contact buyer|Contact seller|transaction-|won the auction/i);
    }
    expect(verdict(win, unsold)).toMatchObject({ send: false });
  });

  it("rechecks the Result, participant, read status and preference before each send", () => {
    const saved = { from: delivery.from, to: [recipient.email], subject: "Saved", text: "Saved", html: "Saved" };
    for (const savedEmail of [null, saved]) {
      const attempt = { ...win, savedEmail };
      expect(verdict(attempt, sold)).toMatchObject({ send: true, ...(savedEmail && { email: savedEmail }) });
      for (const changed of [
        { status: "LIVE" }, { id: "different" }, { result: null }, { highestBidderId: "other" },
      ] as const) {
        expect(verdict(attempt, { ...sold, ...changed })).toEqual({ send: false, reason: "alert_no_longer_relevant" });
      }
      expect(verdict({ ...attempt, read: true }, sold)).toMatchObject({ send: false });
      expect(verdict({ ...attempt, recipient: { ...recipient, auctionResultEmailsEnabled: false } }, sold))
        .toEqual({ send: false, reason: "email_disabled_or_missing" });
    }
  });

  describe("completion emails", () => {
    const handoff = {
      ...sold, highestBidderId: "buyer", paymentSellerConfirmedAt: auctionNow,
      paperworkBuyerConfirmedAt: auctionNow, completionReminderClaimedFor: auctionNow,
    };
    const confirmation = confirmationNotification(handoff, "seller", "payment", auctionNow);
    const [reminder] = completionReminders(handoff, transactionCompletion(handoff), auctionNow, auctionNow);
    const optedIn = { ...recipient, completionEmailsEnabled: true, auctionResultEmailsEnabled: false };

    it.each([confirmation, reminder])("links the $title email through sign-in and checks consent on every attempt", draft => {
      const result = verdict({ ...draft, recipient: optedIn }, handoff);
      expect(result).toMatchObject({ send: true, namespace: "completion" });
      if (!result.send) return;
      expect(result.email.subject).toBe(`${draft.title} — 2020 Porsche 911`);
      for (const body of [result.email.html, result.email.text]) {
        expect(body).toContain(draft.message);
        expect(body).toContain(`https://bidlane.example/signin?callbackUrl=${encodeURIComponent(draft.href)}`);
        expect(body).toContain("https://bidlane.example/account/notifications");
      }
      for (const savedEmail of [null, result.email]) {
        const attempt = { ...draft, savedEmail, recipient: optedIn };
        expect(verdict({ ...attempt, recipient }, handoff)).toEqual({ send: false, reason: "email_disabled_or_missing" });
        expect(verdict({ ...attempt, read: true }, handoff)).toMatchObject({ send: false });
        for (const change of [
          { result: "RESERVE_NOT_MET" }, { status: "LIVE" }, { highestBidderId: "other" },
          { highestBidderId: null }, { userId: "buyer" }, { id: "other" },
        ]) {
          expect(verdict(attempt, { ...handoff, ...change })).toEqual({ send: false, reason: "alert_no_longer_relevant" });
        }
      }
    });

    it("preserves confirmation history but drops a Failed handoff reminder even with saved email content", () => {
      const failed = { ...handoff, handoffFailedAt: auctionNow };
      const attempt = { ...reminder, recipient: optedIn };
      const original = verdict(attempt, handoff);
      if (!original.send) throw new Error("Expected the original reminder");
      expect(verdict({ ...attempt, savedEmail: original.email }, failed).send).toBe(false);
      expect(verdict({ ...confirmation, recipient: optedIn }, failed).send).toBe(true);
    });

    it("skips withdrawn or replaced confirmations and reminders from a previous stall", () => {
      const later = new Date(auctionNow.getTime() + 1);
      for (const date of [null, later]) {
        expect(verdict({ ...confirmation, recipient: optedIn }, { ...handoff, paymentSellerConfirmedAt: date })).toMatchObject({ send: false });
        expect(verdict({ ...reminder, recipient: optedIn }, { ...handoff, completionReminderClaimedFor: date })).toMatchObject({ send: false });
      }
      expect(verdict({ ...confirmation, recipient: optedIn, userId: "seller" }, handoff)).toMatchObject({ send: false });
      expect(verdict({ ...reminder, recipient: optedIn }, {
        ...handoff, paymentBuyerConfirmedAt: later, pickupBuyerConfirmedAt: later,
      })).toMatchObject({ send: false });
    });
  });

  it("builds a first outbid email under the outbid namespace", () => {
    expect(verdict()).toEqual({
      send: true,
      namespace: "outbid",
      email: expect.objectContaining({ to: ["buyer@example.com"], subject: "You’ve been outbid — 2020 Porsche 911" }),
    });
  });

  it("skips a Notification whose kind is never emailed", () => {
    expect(verdict({ kind: "comment" })).toEqual({ send: false, reason: "not_emailable" });
  });

  it.each([
    ["the recipient is gone", { recipient: null }],
    ["the recipient has no address", { recipient: { ...recipient, email: null } }],
    ["outbid emails are off", { recipient: { ...recipient, outbidEmailsEnabled: false } }],
  ])("skips an outbid email when %s", (_, overrides) => {
    expect(verdict(overrides)).toEqual({ send: false, reason: "email_disabled_or_missing" });
  });

  it("checks each kind's own preference", () => {
    const outbidOff = { recipient: { ...recipient, outbidEmailsEnabled: false } };
    expect(verdict({ ...outbidOff, kind: "auction" })).toMatchObject({ send: true, namespace: "ending-soon" });
    expect(verdict({ kind: "auction", recipient: { ...recipient, endingSoonEmailsEnabled: false } })).toEqual({
      send: false,
      reason: "email_disabled_or_missing",
    });
  });

  it("checks the preference on a retry too", () => {
    const savedEmail = verdict().send ? (verdict() as { email: NotificationEmail }).email : null;
    expect(verdict({ savedEmail, recipient: { ...recipient, outbidEmailsEnabled: false } })).toEqual({
      send: false,
      reason: "email_disabled_or_missing",
    });
  });

  it("reuses the saved email on a retry, even once the Listing has changed", () => {
    const savedEmail = { from: "old@example.com", to: ["buyer@example.com"], subject: "Saved", text: "Saved", html: "Saved" };
    expect(verdict({ savedEmail, read: true }, makeListing({ highestBidderId: "buyer", currentBid: 99_999 }))).toEqual({
      send: true,
      namespace: "outbid",
      email: savedEmail,
    });
  });

  it("skips a retry whose recipient changed their address", () => {
    const savedEmail = { from: "alerts@example.com", to: ["old@example.com"], subject: "Saved", text: "Saved", html: "Saved" };
    expect(verdict({ savedEmail })).toEqual({ send: false, reason: "recipient_changed" });
  });

  it.each([
    ["first attempt", null],
    ["retry", { from: "alerts@example.com", to: ["buyer@example.com"], subject: "Saved", text: "Saved", html: "Saved" }],
  ])("skips a %s once the deadline has passed or the Listing is gone", (_, savedEmail) => {
    for (const kind of ["bid", "auction"] as const) {
      expect(verdict({ kind, savedEmail }, makeListing({ auctionEndsAt: auctionNow }))).toEqual({
        send: false,
        reason: "alert_no_longer_relevant",
      });
      expect(verdict({ kind, savedEmail }, null)).toEqual({ send: false, reason: "alert_no_longer_relevant" });
    }
  });

  it("skips a read ending-soon reminder, on a retry too", () => {
    const savedEmail = { from: "alerts@example.com", to: ["buyer@example.com"], subject: "Saved", text: "Saved", html: "Saved" };
    expect(verdict({ kind: "auction", read: true })).toEqual({ send: false, reason: "alert_no_longer_relevant" });
    expect(verdict({ kind: "auction", read: true, savedEmail })).toEqual({ send: false, reason: "alert_no_longer_relevant" });
  });
});
