import { randomUUID } from "node:crypto";
import cloudinary from "./cloudinary";
import { getNativeRepositories } from "@/server/platform/native-repositories";
import { logger } from "@/server/platform/logger";
import { MAX_UPLOAD_BYTES, uploadFormats, type UploadKind } from "@/domain/uploads/upload-policy";

export type UploadOutcome =
  | { ok: true; url: string }
  | { ok: false; reason: "unconfigured" | "too-large" | "unexpected-file" | "storage-failed" }
  /** The provider couldn't decode the file as one of the kind's formats. */
  | { ok: false; reason: "unreadable-file"; kind: UploadKind };

export async function saveUploadedFile(input: { userId: string; kind: UploadKind; file: File; listingId?: string }): Promise<UploadOutcome> {
  const cloud = process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME?.trim();
  if (!cloud || !process.env.NEXT_PUBLIC_CLOUDINARY_API_KEY || !process.env.CLOUDINARY_API_SECRET) {
    return { ok: false, reason: "unconfigured" };
  }
  if (!input.file.size || input.file.size > MAX_UPLOAD_BYTES) return { ok: false, reason: "too-large" };
  const publicId = `bidlane/${input.userId}/${input.kind.toLowerCase()}/${randomUUID()}`;
  let attempted = false;
  try {
    // The SDK signs this server-chosen request. No signing capability or
    // provider API secret is returned to the browser. URLs are never fetched.
    const bytes = Buffer.from(await input.file.arrayBuffer());
    attempted = true;
    const result = await cloudinary.uploader.upload(`data:application/octet-stream;base64,${bytes.toString("base64")}`, {
      public_id: publicId, resource_type: "image", type: "upload", overwrite: false,
      use_filename: false, unique_filename: false, allowed_formats: uploadFormats(input.kind), timeout: 15000,
    });
    const expectedUrl = `https://res.cloudinary.com/${cloud}/image/upload/v${result.version}/${publicId}.${result.format}`;
    if (result.public_id !== publicId || result.resource_type !== "image" || result.type !== "upload" ||
      !Number.isSafeInteger(result.version) || result.version <= 0 ||
      !uploadFormats(input.kind).includes(result.format) || !Number.isSafeInteger(result.bytes) ||
      result.bytes <= 0 || result.bytes > MAX_UPLOAD_BYTES || result.secure_url !== expectedUrl) {
      await cleanUp(publicId);
      return { ok: false, reason: "unexpected-file" };
    }
    await getNativeRepositories().assets.register({
      id: publicId, userId: input.userId, kind: input.kind, listingId: input.listingId ?? null,
      url: result.secure_url, bytes: result.bytes, format: result.format,
    });
    return { ok: true, url: result.secure_url };
  } catch (error) {
    if (attempted) await cleanUp(publicId);
    if (typeof error === "object" && error !== null && "http_code" in error && error.http_code === 400) {
      return { ok: false, reason: "unreadable-file", kind: input.kind };
    }
    // Provider/DB errors can contain file data or credentials. Log nothing else from them.
    logger.warn("upload.storage_failed", failureDetails(error));
    return { ok: false, reason: "storage-failed" };
  }
}

/** The error's name and HTTP status. Cloudinary rejects with plain objects, nesting connection failures under `error`. */
function failureDetails(thrown: unknown) {
  const { error = thrown } = Object(thrown);
  const { name, http_code } = Object(error);
  return {
    name: typeof name === "string" ? name : undefined,
    http_code: typeof http_code === "number" ? http_code : undefined,
  };
}

async function cleanUp(publicId: string) {
  try { await cloudinary.uploader.destroy(publicId, { resource_type: "image", type: "upload", invalidate: true }); }
  catch { logger.warn("upload.orphan_cleanup_failed"); }
}
