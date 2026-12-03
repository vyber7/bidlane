import { createHash } from "node:crypto";
import type { z } from "@/domain/schemas/zod";
import { contactSchema } from "@/domain/schemas/contact";
import { admitQuota } from "@/server/quotas/quota-admission";
import { contactQuota } from "@/server/quotas/contact-quota";
import { logger } from "@/server/platform/logger";
import { EmailProviderError, emailSender, sendEmail } from "@/server/email/email";
import { route } from "@/app/api/route-adapter";

type ContactOutcome =
  | { ok: true }
  | { ok: false; reason: "unconfigured" | "rejected" }
  | { ok: false; reason: "rate-limited"; retryAfter: number };

async function sendContactMessage(input: z.output<typeof contactSchema>): Promise<ContactOutcome> {
  // Silently accept the spam trap without emailing or consuming quotas.
  if (input.website) return { ok: true };

  const from = emailSender();
  if (!from) return { ok: false, reason: "unconfigured" };

  const admission = await admitQuota(contactQuota, input.email);
  if (!admission.admitted) return { ok: false, reason: "rate-limited", retryAfter: admission.retryAfter };

  const payload = {
    from,
    to: ["support@bidlane.net"],
    reply_to: input.email,
    subject: `[BidLane support] ${input.topic} — ${input.name}`,
    text: `Name: ${input.name}\nEmail: ${input.email}\nTopic: ${input.topic}\n\n${input.message}`,
  };
  // Preserve the same provider key on retries after an uncertain timeout.
  // Include the payload hash so edited messages never reuse a different body.
  const hash = createHash("sha256").update(JSON.stringify(payload)).digest("hex");
  try {
    await sendEmail(payload, `contact/${input.submissionId}/${hash}`);
  } catch (error) {
    // A request that never reached the provider is handled as unexpected.
    if (!(error instanceof EmailProviderError) || error.code === "network_error") throw error;
    // Provider errors carry codes only, never bodies with the visitor's details.
    logger.warn("contact.email_rejected", { code: error.code });
    return { ok: false, reason: "rejected" };
  }
  return { ok: true };
}

const sendFailed = "We couldn’t send your message. Please try again or email support@bidlane.net.";

export const POST = route({
  signIn: "none",
  body: { schema: contactSchema },
  run: ({ body }) => sendContactMessage(body),
  refusals: {
    unconfigured: [503, "Messaging is temporarily unavailable. Please email support@bidlane.net directly."],
    "rate-limited": ({ retryAfter }) => [429, "Too many messages. Please wait before trying again.", { "Retry-After": String(retryAfter) }],
    rejected: [502, sendFailed],
  },
  respond: () => Response.json({ success: true }),
  // Database/network errors can contain request data; keep contact logs private.
  failure: { event: "contact.send_failed", message: sendFailed, private: true },
});
