import { z } from "@/domain/schemas/zod";
import { listingIdSchema } from "@/domain/schemas/common";
import { getNativeRepositories } from "@/server/platform/native-repositories";
import { listingCapabilities } from "@/domain/listing/listing-capabilities";
import { correctionRefusalMessages } from "@/server/listing/listing-correction";
import { MAX_UPLOAD_BODY_BYTES, MAX_UPLOAD_BYTES, MAX_UPLOAD_SIZE_LABEL, UPLOAD_KINDS } from "@/domain/uploads/upload-policy";
import { checkUploadLimit } from "@/server/quotas/upload-rate-limit";
import { saveUploadedFile } from "@/server/uploads/server-upload";
import { route } from "@/app/api/route-adapter";

// Public, credential-free readiness contract for the coordinated cutover.
export const GET = route({
  signIn: "none",
  run: async () => ({ ok: true as const, policy: "authenticated-4mb-v1", maxBytes: MAX_UPLOAD_BYTES }),
  refusals: {},
  respond: ({ policy, maxBytes }) => Response.json({ policy, maxBytes }, { headers: { "Cache-Control": "no-store" } }),
  failure: { event: "upload.policy_failed", message: "Unable to read the upload policy" },
});

const tooLarge = { ok: false, reason: "too-large" } as const;
const invalid = (message: string) => ({ ok: false, reason: "invalid-upload", message }) as const;

/** Counts actual streamed bytes; Content-Length can be absent or dishonest. */
async function readForm(request: Request) {
  const contentType = request.headers.get("content-type") ?? "";
  if (!/^multipart\/form-data\s*;/i.test(contentType) || !request.body) return invalid("Choose a file to upload.");
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      length += chunk.value.byteLength;
      if (length > MAX_UPLOAD_BODY_BYTES) {
        await reader.cancel();
        return tooLarge;
      }
      chunks.push(chunk.value);
    }
  } finally { reader.releaseLock(); }
  try {
    return { ok: true, form: await new Response(Buffer.concat(chunks), { headers: { "Content-Type": contentType } }).formData() } as const;
  } catch { return invalid("Invalid file upload."); }
}

async function readUpload(request: Request) {
  const read = await readForm(request);
  if (!read.ok) return read;
  const { form } = read;
  for (const key of form.keys()) if (!["file", "kind", "listingId"].includes(key) || form.getAll(key).length !== 1) return invalid("Invalid upload options.");
  const kind = z.enum(UPLOAD_KINDS).safeParse(form.get("kind"));
  if (!kind.success) return invalid(kind.error.issues[0].message);
  const file = form.get("file");
  if (!(file instanceof File) || !file.size) return invalid("Choose a nonempty file to upload.");
  if (file.size > MAX_UPLOAD_BYTES) return tooLarge;
  const listingId = listingIdSchema.optional().safeParse(form.get("listingId") ?? undefined);
  if (!listingId.success) return invalid(listingId.error.issues[0].message);
  if (listingId.data && kind.data === "PROFILE") return invalid("Profile uploads cannot target a listing.");
  return { ok: true, kind: kind.data, file, listingId: listingId.data } as const;
}

export const POST = route({
  signIn: "user",
  run: async ({ user, request }) => {
    // The quota counts attempts, so it is charged before the body is read.
    const quota = await checkUploadLimit(user.id);
    if (!quota.ok) return quota;
    const upload = await readUpload(request);
    if (!upload.ok) return upload;
    const { kind, file, listingId } = upload;
    if (listingId) {
      const listing = await getNativeRepositories().listingAuthoring.find(listingId);
      const correct = listing && listingCapabilities(listing, user, Date.now()).correct;
      if (!correct || (!correct.allowed && correct.reason === "not-seller")) return { ok: false, reason: "not-found" } as const;
      if (!correct.allowed) return { ok: false, reason: "not-correctable" } as const;
    }
    return saveUploadedFile({ userId: user.id, kind, file, listingId });
  },
  refusals: {
    "rate-limited": ({ retryAfter }) => [429, "Upload limit reached. Please try again later.", { "Retry-After": String(retryAfter) }],
    "invalid-upload": ({ message }) => [400, message],
    "too-large": [413, `Choose a file no larger than ${MAX_UPLOAD_SIZE_LABEL}.`],
    "not-found": [404, correctionRefusalMessages["not-found"]],
    "not-correctable": [409, correctionRefusalMessages["not-correctable"]],
    unconfigured: [503, "Uploads are temporarily unavailable."],
    "unexpected-file": [400, `Upload a JPG, PNG, or WebP photo, or a PDF vehicle record, up to ${MAX_UPLOAD_SIZE_LABEL}.`],
    "unreadable-file": ({ kind }) => [400, kind === "RECORD" ? "Choose a valid PDF, JPG, PNG, or WebP record." : "Choose a valid JPG, PNG, or WebP photo."],
    "storage-failed": [503, "Couldn’t upload the file. Check your connection and try again."],
  },
  respond: ({ url }) => Response.json({ url }, { status: 201, headers: { "Cache-Control": "no-store" } }),
  failure: {
    event: "upload.request_failed",
    message: "Uploads are temporarily unavailable. Please try again later.",
    // Errors here may carry file contents or provider credentials.
    private: true,
  },
});
