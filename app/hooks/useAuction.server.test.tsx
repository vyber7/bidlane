import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { makeBid, makeComment, makePublicListing } from "@/app/test/auction-fixtures";
import type { BidWithAuthor, CommentWithAuthor } from "@/domain/types";
import type { PublicListing } from "@/domain/listing/listing-codec";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("react-hot-toast", () => ({ toast: { error: vi.fn() } }));
import useAuction from "./useAuction";

// This file runs without a DOM, like a server render.
function Activity({ listing, bids, comments }: { listing: PublicListing; bids: BidWithAuthor[]; comments: CommentWithAuthor[] }) {
  const auction = useAuction(listing, { bids, comments });
  return createElement("p", null, [
    `price:${auction.listing.currentBid}`,
    ...auction.bids.map((bid) => `bid:${bid.id}`),
    ...auction.comments.map((comment) => `comment:${comment.id}`),
  ].join(" "));
}

describe("server rendering", () => {
  it("includes the Listing's bids and comments", () => {
    const html = renderToString(<Activity listing={makePublicListing({ currentBid: 12000 })} bids={[makeBid({ id: "b1" })]} comments={[makeComment({ id: "c1" })]} />);
    expect(html).toBe("<p>price:12000 bid:b1 comment:c1</p>");
  });

  it("shares no view between renders", () => {
    renderToString(<Activity listing={makePublicListing({ currentBid: 12000 })} bids={[makeBid({ id: "b1" })]} comments={[makeComment({ id: "c1" })]} />);
    const html = renderToString(<Activity listing={makePublicListing({ currentBid: 11000 })} bids={[makeBid({ id: "b2" })]} comments={[]} />);
    expect(html).toBe("<p>price:11000 bid:b2</p>");
  });
});
