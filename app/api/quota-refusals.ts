import type { RefusalHttp } from "@/app/api/route-adapter";

/** The shared answers to an abuse quota's refusals. */
export const tooManyRequests = (retryAfter: number): RefusalHttp =>
  [429, "Too many requests. Please wait before trying again.", { "Retry-After": String(retryAfter) }];
export const quotaUnavailable: RefusalHttp = [503, "This action is temporarily unavailable. Please try again later."];
