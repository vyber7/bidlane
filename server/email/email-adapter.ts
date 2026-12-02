// The contract every email adapter implements. Kept apart from the port in
// ./email so the adapters never import the module that selects them.

/** One email as the provider receives it. */
export type EmailMessage = {
  from: string;
  to: string[];
  subject: string;
  text: string;
  html?: string;
  /** Where replies go, when not to the sender. */
  reply_to?: string;
};

/** A provider refusal or failure, carrying only provider codes, never message text. */
export class EmailProviderError extends Error {
  constructor(
    public code: string,
    public retryable: boolean,
    public retryAfterMs = 0,
    public stopBatch = false,
  ) {
    super(code);
  }
}

/**
 * Where email delivery meets the email provider. Resend is the production
 * adapter; tests install the in-memory fake from `./testing`.
 */
export interface EmailAdapter {
  /** The sender address, or null when this adapter cannot send. */
  sender(): string | null;
  /**
   * Sends one email and resolves with the provider's id. Retrying with the same
   * idempotency key never sends a second email. Throws `EmailProviderError`.
   */
  send(message: EmailMessage, idempotencyKey?: string): Promise<string>;
}
