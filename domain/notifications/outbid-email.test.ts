import { describe, expect, it } from "vitest";
import { buildOutbidEmail } from "./notification-email";

describe("outbid email", () => {
  it("escapes listing content and includes plain text, auction and preference links", () => {
    const email = buildOutbidEmail({
      from: "alerts@example.com",
      origin: "https://bidlane.example",
      to: "buyer@example.com",
      vehicle: '<img src=x onerror="bad()"> & Coupe',
      listingId: "car",
    });
    expect(email.html).not.toContain("<img src=x");
    expect(email.html).toContain("&lt;img src=x");
    expect(email.text).toContain("https://bidlane.example/listing/car#bids");
    expect(email.html).toContain(
      "https://bidlane.example/account/notifications",
    );
    expect(email.to).toEqual(["buyer@example.com"]);
  });
});
