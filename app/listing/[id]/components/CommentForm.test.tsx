// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { AuctionProvider } from "@/app/context/AuctionContext";
import { makeComment, makePublicListing as makeListing } from "@/app/test/auction-fixtures";
import Comments from "./Comments";

const mocks = vi.hoisted(() => ({ post: vi.fn(), refresh: vi.fn() }));
vi.mock("@/app/hooks/api-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/app/hooks/api-client")>();
  // The Auction view sends its own requests, such as Finalization; keep them out of the requests under test.
  const post = (url: string, ...rest: unknown[]) => url === "/api/comments" ? mocks.post(url, ...rest) : Promise.resolve({ data: {} });
  return { ...actual, api: { ...actual.api, post } };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
import { installFakeRealtime, type FakeRealtime } from "@/server/realtime/testing";
import { ApiRequestError } from "@/app/hooks/api-client";

const listing = makeListing();
const posted = makeComment({ id: "comment-9", listingId: listing.id, body: "Any rust underneath?" });
const uncertainMessage = "We couldn’t confirm whether your comment was posted. Retry the same comment to check its result.";

let realtime: FakeRealtime;
beforeEach(() => {
  vi.clearAllMocks();
  realtime = installFakeRealtime();
  mocks.post.mockResolvedValue({ data: { comment: posted } });
});
afterEach(() => { cleanup(); realtime.uninstall(); });

function renderComments() {
  return render(<AuctionProvider listing={listing} bids={[]} comments={[]} viewerId="buyer"><Comments /></AuctionProvider>);
}

const field = () => screen.getByLabelText("Your Comment") as HTMLTextAreaElement;
async function postComment(text = "Any rust underneath?") {
  fireEvent.change(field(), { target: { value: text } });
  await act(async () => { fireEvent.submit(field().closest("form")!); });
}
const shownComments = () => screen.queryAllByText("Any rust underneath?").filter((node) => node.tagName !== "TEXTAREA");
const timeout = () => new ApiRequestError("The request did not complete.");
const refusal = (status: number, error: string) => new ApiRequestError("Request failed", { status, data: { error } });

describe("posting a comment", () => {
  it("posts the comment under an Idempotency-Key, clears the field and confirms it", async () => {
    renderComments();
    await postComment();
    expect(mocks.post).toHaveBeenCalledExactlyOnceWith(
      "/api/comments",
      { comment: "Any rust underneath?", listingId: listing.id },
      { headers: { "Idempotency-Key": expect.stringMatching(/^[a-zA-Z0-9_-]{16,128}$/) } },
    );
    expect(field().value).toBe("");
    expect(shownComments()).toHaveLength(1);
    expect(screen.getByRole("status").textContent).toBe("Comment posted.");
  });

  it("treats a timed-out post as uncertain and retries the same comment under the same key, showing it once", async () => {
    mocks.post.mockRejectedValueOnce(timeout());
    renderComments();
    await postComment();
    expect(screen.getByRole("alert").textContent).toBe(uncertainMessage);
    expect(field().readOnly).toBe(true);
    expect(field().value).toBe("Any rust underneath?");
    expect(window.dispatchEvent(new Event("beforeunload", { cancelable: true }))).toBe(false);

    // A second comment is blocked while this one is uncertain.
    await act(async () => { fireEvent.submit(field().closest("form")!); });
    expect(mocks.post).toHaveBeenCalledOnce();

    // The earlier attempt had committed: its Real-time update arrives before the replay's response.
    await act(async () => { realtime.deliver(`listing:${listing.id}`, "new-comment", posted); });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Retry Same Comment" })); });
    const [first, retry] = mocks.post.mock.calls;
    expect(retry).toEqual(first);
    expect(shownComments()).toHaveLength(1);
    expect(field().value).toBe("");
    expect(field().readOnly).toBe(false);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("status").textContent).toBe("Comment posted.");
  });

  it("disables both Retry and Discard while a retry is sending", async () => {
    mocks.post.mockRejectedValueOnce(timeout()).mockReturnValueOnce(new Promise(() => {}));
    renderComments();
    await postComment();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Retry Same Comment" })); });
    expect(screen.getByRole("button", { name: "Posting…" })).toHaveProperty("disabled", true);
    expect(screen.getByRole("button", { name: "Discard Unconfirmed Comment" })).toHaveProperty("disabled", true);
  });

  it("treats a rate-limited post as uncertain", async () => {
    mocks.post.mockRejectedValueOnce(refusal(429, "Too many requests"));
    renderComments();
    await postComment();
    expect(screen.getByRole("alert").textContent).toBe(uncertainMessage);
    expect(screen.getByRole("button", { name: "Retry Same Comment" })).toBeDefined();
  });

  it("keeps the pending comment when the session expires during a retry", async () => {
    mocks.post.mockRejectedValueOnce(timeout()).mockRejectedValueOnce(refusal(401, "Please sign in"));
    renderComments();
    await postComment();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Retry Same Comment" })); });
    expect(screen.getByRole("alert").textContent).toBe(uncertainMessage);
    expect(field().value).toBe("Any rust underneath?");
  });

  it("shows a refused comment's reason and lets the commenter edit and post a fresh comment", async () => {
    mocks.post.mockRejectedValueOnce(refusal(409, "Comments open after the listing is approved."));
    renderComments();
    await postComment();
    expect(screen.getByRole("alert").textContent).toBe("Comments open after the listing is approved.");
    expect(screen.queryByRole("button", { name: "Retry Same Comment" })).toBeNull();
    expect(field().readOnly).toBe(false);

    await postComment("Any rust underneath? Asking again.");
    const [refused, fresh] = mocks.post.mock.calls;
    expect(fresh[1]).toEqual({ comment: "Any rust underneath? Asking again.", listingId: listing.id });
    expect(fresh[2].headers["Idempotency-Key"]).not.toBe(refused[2].headers["Idempotency-Key"]);
  });

  it("lets the commenter discard an uncertain comment, keeping their text", async () => {
    mocks.post.mockRejectedValueOnce(timeout());
    renderComments();
    await postComment();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Discard Unconfirmed Comment" })); });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("button", { name: "Retry Same Comment" })).toBeNull();
    expect(field().readOnly).toBe(false);
    expect(field().value).toBe("Any rust underneath?");

    await act(async () => { fireEvent.submit(field().closest("form")!); });
    const [abandoned, fresh] = mocks.post.mock.calls;
    expect(fresh[2].headers["Idempotency-Key"]).not.toBe(abandoned[2].headers["Idempotency-Key"]);
  });
});
