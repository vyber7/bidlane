import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, ApiRequestError, getApiErrorMessage } from "./api-client";

const fetchMock = vi.fn<typeof fetch>();
beforeEach(() => vi.stubGlobal("fetch", fetchMock));
afterEach(() => { vi.unstubAllGlobals(); fetchMock.mockReset(); });

const answer = (body: string, status = 200) => fetchMock.mockResolvedValueOnce(new Response(body || null, { status }));
const sent = () => {
  const [url, init] = fetchMock.mock.calls[0];
  return { url, method: init?.method, headers: init?.headers as Record<string, string>, body: init?.body };
};

describe("API requests", () => {
  it("sends a JSON body and resolves with the parsed response", async () => {
    answer(JSON.stringify({ watching: true }));
    await expect(api.post("/api/update-watchlist", { listingId: "listing-1", watching: true }))
      .resolves.toEqual({ data: { watching: true } });
    expect(sent()).toEqual({
      url: "/api/update-watchlist",
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify({ listingId: "listing-1", watching: true }),
    });
  });

  it("sends FormData as is, so the browser sets the multipart boundary", async () => {
    answer(JSON.stringify({ url: "https://res.cloudinary.com/photo.jpg" }));
    const form = new FormData();
    form.set("kind", "PHOTO");
    await api.post("/api/uploads", form);
    expect(sent().body).toBe(form);
    expect(sent().headers).toEqual({ Accept: "application/json" });
  });

  it("sends GET and bodiless requests without a body or content type", async () => {
    answer("{}");
    await api.get("/api/notifications?view=all");
    expect(sent()).toMatchObject({ method: "GET", body: undefined, headers: { Accept: "application/json" } });
  });

  it("adds the caller's headers", async () => {
    answer("{}");
    await api.patch("/api/listing-drafts/draft-1", { revision: 2 }, { headers: { "Idempotency-Key": "key-1" } });
    expect(sent().headers).toMatchObject({ "Idempotency-Key": "key-1", "Content-Type": "application/json" });
  });

  it("sends a DELETE body", async () => {
    answer("{}");
    await api.delete("/api/listing-drafts/draft-1", { revision: 3 });
    expect(sent()).toMatchObject({ method: "DELETE", body: JSON.stringify({ revision: 3 }) });
  });

  it.each([["", ""], ["Accepted", "Accepted"]])("resolves a non-JSON body %j as text", async (body, data) => {
    answer(body);
    await expect(api.post("/api/listing-view", { listingId: "listing-1" })).resolves.toEqual({ data });
  });

  it("rejects a non-2xx answer with its status and parsed body", async () => {
    answer(JSON.stringify({ error: "Auction changed" }), 409);
    const error = await api.post("/api/place-bid", {}).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ApiRequestError);
    expect(error).toMatchObject({ message: "Request failed with status code 409", response: { status: 409, data: { error: "Auction changed" } } });
  });

  it("rejects without a response when the request does not complete", async () => {
    const cause = new TypeError("Failed to fetch");
    fetchMock.mockRejectedValueOnce(cause);
    const error = await api.post("/api/place-bid", {}).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ApiRequestError);
    expect(error).toMatchObject({ response: undefined, cause });
  });
});

function responseError(data: unknown) {
  return new ApiRequestError("Request failed", { status: 400, data });
}

describe("API error messages", () => {
  it("reads the server's public validation message", () => {
    expect(getApiErrorMessage(responseError({ error: "Bid must be at least 12500" }), "Unable to bid")).toBe("Bid must be at least 12500");
  });

  it.each([null, [], "<html>Bad gateway</html>", { error: 123 }, { error: "   " }, { message: "Unexpected shape" }])(
    "uses a friendly fallback for a malformed response %j", (data) => {
      expect(getApiErrorMessage(responseError(data), "Please try again")).toBe("Please try again");
    }
  );

  it("does not expose internal or network error details", () => {
    expect(getApiErrorMessage(new Error("private details"), "Please try again")).toBe("Please try again");
    expect(getApiErrorMessage(new ApiRequestError("Connection refused"), "Please try again")).toBe("Please try again");
  });
});
