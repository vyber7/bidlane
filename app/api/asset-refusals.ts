import type { AssetRejection } from "@/server/uploads/uploaded-assets";
import type { RefusalHttp } from "@/app/api/route-adapter";

/** The shared answers to an uploaded file's ownership refusals. */
export const assetRefusals = {
  "file-not-uploaded": [400, "Use files uploaded through your BidLane account."],
  "file-not-owned": [400, "Use files uploaded through your BidLane account for this purpose."],
  "uploads-unavailable": [503, "Uploads are temporarily unavailable."],
} as const satisfies Record<AssetRejection, RefusalHttp>;
