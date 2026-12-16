import { describe, expect, it } from "vitest";
import { auctionNow, makeListing } from "@/app/test/auction-fixtures";
import { completionReminderDueAt, transactionCompletion, transactionHref } from "@/domain/listing/transaction-completion";
import { completionReminders, confirmationNotification } from "./completion-notifications";

const sale = { ...makeListing({ status: "ENDED", result: "SOLD" }), highestBidderId: "buyer" };
const due = completionReminderDueAt(auctionNow);

describe("Sold Auction completion notifications", () => {
  it.each([["buyer", "seller"], ["seller", "buyer"]] as const)("sends the %s’s confirmation only to the %s", (actor, other) => {
    const item = confirmationNotification(sale, actor, "paperwork", auctionNow);
    expect(item).toMatchObject({
      kind: "completion", userId: other, title: `The ${actor} confirmed paperwork`,
      href: transactionHref(sale.id), createdAt: auctionNow,
    });
    expect(item.message).toContain("2020 Porsche 911");
    expect(item.emailListingId).toBeUndefined();
  });

  it("names only the recipient’s outstanding steps and keeps the key across runs", () => {
    const progress = transactionCompletion({ paymentBuyerConfirmedAt: auctionNow, pickupSellerConfirmedAt: auctionNow });
    const notices = completionReminders(sale, progress, due, due);
    expect(notices.map(item => item.userId)).toEqual(["buyer", "seller"]);
    expect(notices[0].message).toContain("paperwork and pickup");
    expect(notices[0].message).not.toContain("payment");
    expect(notices[1].message).toContain("payment and paperwork");
    expect(notices[1].message).not.toContain("pickup");
    const later = new Date(due.getTime() + 60000);
    expect(completionReminders(sale, progress, due, later)[0].eventKey).toBe(notices[0].eventKey);
    expect(completionReminders(sale, progress, later, later)[0].eventKey).not.toBe(notices[0].eventKey);
  });

  it("leaves a participant who confirmed everything alone, including when both are done", () => {
    const progress = transactionCompletion({
      paymentBuyerConfirmedAt: auctionNow, paperworkBuyerConfirmedAt: auctionNow, pickupBuyerConfirmedAt: auctionNow,
      paymentSellerConfirmedAt: auctionNow, paperworkSellerConfirmedAt: auctionNow,
    });
    expect(completionReminders(sale, progress, due, due).map(item => item.userId)).toEqual(["seller"]);
    progress.pickup.seller = auctionNow.toISOString();
    expect(completionReminders(sale, progress, due, due)).toEqual([]);
  });
});
