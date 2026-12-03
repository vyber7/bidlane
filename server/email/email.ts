import "server-only";

import type { EmailDelivery } from "@/domain/email/email-outbox";
import type { EmailAdapter, EmailMessage } from "./email-adapter";
import { resendEmailAdapter } from "./resend-email";

export { EmailProviderError, type EmailAdapter, type EmailMessage } from "./email-adapter";

let installed: EmailAdapter | null = null;

/** Replaces the adapter, for tests. Returns a function that restores the default. */
export function installEmailAdapter(adapter: EmailAdapter) {
  installed = adapter;
  return () => {
    if (installed === adapter) installed = null;
  };
}

const adapter = () => installed ?? resendEmailAdapter;

/** The sender address, or null when email cannot be sent. */
export function emailSender() {
  return adapter().sender();
}

/** The application origin for links in emails, when it is safe to put in one. */
function linkOrigin() {
  const origin = process.env.NEXTAUTH_URL;
  if (!origin) return null;
  try {
    const url = new URL(origin);
    if (
      url.protocol !== "https:" &&
      !(url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname))
    )
      return null;
    if (url.username || url.password) return null;
    return url.origin;
  } catch {
    return null;
  }
}

/**
 * The sender address and link origin, or null when email cannot be sent.
 * Callers check this before claiming work, so nothing is queued or claimed
 * while email is not configured.
 */
export function getEmailConfiguration(): EmailDelivery | null {
  const from = emailSender();
  const origin = linkOrigin();
  if (!from || !origin) return null;
  return { from, origin };
}

/** Sends one email through the installed adapter. Throws `EmailProviderError`. */
export function sendEmail(message: EmailMessage, idempotencyKey?: string) {
  return adapter().send(message, idempotencyKey);
}
