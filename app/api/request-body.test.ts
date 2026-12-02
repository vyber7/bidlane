import { describe, expect, it } from "vitest";

import { isJsonObject, readBoundedBody, readJsonObject } from "./request-body";

describe("request bodies", () => {
  const post = (body: BodyInit, headers?: HeadersInit) => new Request("http://localhost/api", { method: "POST", body, headers });

  it("refuses an oversized JSON body before parsing it", async () => {
    await expect(readJsonObject(post(JSON.stringify({ text: "x".repeat(262144) })))).resolves.toEqual({ ok: false, reason: "too-large" });
  });
  it("counts UTF-8 bytes and stops dishonest streamed bodies without Content-Length trust", async () => {
    const bytes = new TextEncoder().encode('{"text":"éé"}');
    await expect(readJsonObject(post(bytes, { "content-length": "1" }), bytes.length - 1)).resolves.toEqual({ ok: false, reason: "too-large" });
    await expect(readJsonObject(post(bytes), bytes.length)).resolves.toEqual({ ok: true, object: { text: "éé" } });
  });
  it("cancels the stream as soon as it exceeds its budget", async () => {
    let cancelled = false;
    const stream = new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array(11)); }, cancel() { cancelled = true; } });
    const request = new Request("http://localhost", { method: "POST", body: stream, duplex: "half" } as RequestInit);
    await expect(readBoundedBody(request, 10)).resolves.toEqual({ ok: false, reason: "too-large" });
    expect(cancelled).toBe(true);
  });
  it.each([
    [{}, true],
    [{ listingId: "abc" }, true],
    [[], false],
    [null, false],
    ["object", false],
  ])("identifies JSON objects", (value, expected) => {
    expect(isJsonObject(value)).toBe(expected);
  });
  it.each([
    ['{"watching":false}', { ok: true, object: { watching: false } }],
    ["{", { ok: false, reason: "invalid-json" }],
    ["[]", { ok: false, reason: "not-an-object" }],
  ])("reads the body %s", async (body, expected) => {
    await expect(readJsonObject(post(body))).resolves.toEqual(expected);
  });
});
