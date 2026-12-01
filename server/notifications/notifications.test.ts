import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  makeBid,
  makeListing,
  auctionNow,
} from "@/app/test/auction-fixtures";

const mocks = vi.hoisted(() => ({ warn: vi.fn() }));
vi.mock("@/server/platform/logger", () => ({ logger: { warn: mocks.warn } }));
import { installFakeRealtime, type FakeRealtime } from "@/server/realtime/testing";
import {
  auctionResultNotifications,
  outbidNotifications,
} from "@/domain/notifications/notifications";
import {
  publishNotificationChanges,
  saveNotifications,
} from "./notifications";

let realtime: FakeRealtime;
beforeEach(() => {
  vi.clearAllMocks();
  realtime = installFakeRealtime();
});
afterEach(() => realtime.uninstall());

describe("notification events", () => {
  it("passes stable event keys to the insert-only writer on replay", async () => {
    const insertOnce = vi.fn().mockResolvedValue({ readAt: auctionNow });
    const tx = { notifications: { insertOnce } } as unknown as Parameters<
      typeof saveNotifications
    >[0];
    const events = auctionResultNotifications(
      makeListing({ highestBidderId: "buyer" }),
      "SOLD",
      auctionNow,
    );
    await saveNotifications(tx, events);
    await saveNotifications(tx, events);
    expect(insertOnce).toHaveBeenCalledTimes(4);
    expect(insertOnce.mock.calls[0][0]).toEqual(insertOnce.mock.calls[2][0]);
    expect(insertOnce).toHaveBeenCalledWith(expect.objectContaining({ userId: "buyer", eventKey: `auction-ended:${makeListing().id}` }));
  });

  it("keeps persisted events available if live delivery fails", async () => {
    realtime.failSends();
    await expect(
      publishNotificationChanges(["buyer", "buyer"]),
    ).resolves.toBeUndefined();
    expect(mocks.warn).toHaveBeenCalledExactlyOnceWith(
      "notification.realtime_update_failed",
      { failed: [{ channel: "user", event: "notifications-changed" }] },
    );
  });

  it("passes the email listing reference to the insert-only writer on replay", async () => {
    const insertOnce = vi.fn();
    const tx = { notifications: { insertOnce } } as unknown as Parameters<
      typeof saveNotifications
    >[0];
    const events = outbidNotifications(
      makeListing({ highestBidderId: "previous" }),
      { ...makeBid(), createdAt: auctionNow },
    );
    await saveNotifications(tx, events);
    await saveNotifications(tx, events);
    expect(insertOnce).toHaveBeenCalledTimes(2);
    expect(insertOnce.mock.calls[0][0]).toMatchObject({ emailListingId: makeListing().id });
    expect(insertOnce.mock.calls[1][0]).toEqual(insertOnce.mock.calls[0][0]);
  });
});
