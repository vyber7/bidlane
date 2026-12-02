import type { RefusalHttp } from "./route-adapter";

type BodyRefusal<Reason extends string> = { ok: false; reason: Reason };
export type BoundedBody = { ok: true; bytes: Uint8Array<ArrayBuffer> } | BodyRefusal<"too-large">;
export type JsonObjectBody = { ok: true; object: Record<string, unknown> } | BodyRefusal<"too-large" | "invalid-json" | "not-an-object">;

/** How an unreadable request body is answered, on every route. */
export const bodyRefusals = {
  "too-large": [413, "Request body is too large."],
  "invalid-json": [400, "Invalid JSON body"],
  "not-an-object": [400, "Invalid request body"],
} as const satisfies Record<Exclude<JsonObjectBody, { ok: true }>["reason"], RefusalHttp>;

export function isJsonObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export const MAX_JSON_BODY_BYTES = 256 * 1024;

/** Count actual streamed bytes; Content-Length can be absent or dishonest. */
export async function readBoundedBody(request: Request, maxBytes = MAX_JSON_BODY_BYTES): Promise<BoundedBody> {
  if (!request.body) return { ok: true, bytes: new Uint8Array() };
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        return { ok: false, reason: "too-large" };
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return { ok: true, bytes };
}

export async function readJsonObject(request: Request, maxBytes = MAX_JSON_BODY_BYTES): Promise<JsonObjectBody> {
  const read = await readBoundedBody(request, maxBytes);
  if (!read.ok) return read;
  let body: unknown;
  try {
    body = JSON.parse(new TextDecoder().decode(read.bytes));
  } catch {
    return { ok: false, reason: "invalid-json" };
  }
  return isJsonObject(body) ? { ok: true, object: body } : { ok: false, reason: "not-an-object" };
}
