import { createHash } from "node:crypto";
import { contactSchema } from "@/domain/schemas/contact";
import { apiErrorResponse, errorResponse, parseApiInput, readJsonObject } from "@/server/platform/api-request";
import { contactRetryAfter } from "@/server/quotas/contact-rate-limit";
import { logger } from "@/server/platform/logger";
import { EmailProviderError, emailSender, sendEmail } from "@/server/email/email";

export async function POST(request: Request) {
  try {
    const input = parseApiInput(contactSchema, await readJsonObject(request));
    // Silently accept the spam trap without emailing or consuming quotas.
    if (input.website) return Response.json({ success: true });

    const from = emailSender();
    if (!from) {
      return errorResponse("Messaging is temporarily unavailable. Please email support@bidlane.net directly.", 503);
    }

    const retryAfter = await contactRetryAfter(input.email);
    if (retryAfter) {
      return Response.json({ error: "Too many messages. Please wait before trying again." }, {
        status: 429, headers: { "Retry-After": String(retryAfter) },
      });
    }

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
      // A request that never reached the provider is handled as unexpected below.
      if (!(error instanceof EmailProviderError) || error.code === "network_error") throw error;
      // Provider errors carry codes only, never bodies with the visitor's details.
      logger.warn("contact.email_rejected", { code: error.code });
      return errorResponse("We couldn’t send your message. Please try again or email support@bidlane.net.", 502);
    }
    return Response.json({ success: true });
  } catch (error) {
    const response = apiErrorResponse(error);
    if (response) return response;
    // Database/network errors can contain request data; keep contact logs private.
    logger.warn("contact.send_failed");
    return errorResponse("We couldn’t send your message. Please try again or email support@bidlane.net.", 503);
  }
}
