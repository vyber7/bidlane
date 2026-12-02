import type { EmailMessage } from "./email-adapter";
import { installEmailAdapter } from "./email";

export interface SentEmail {
  message: EmailMessage;
  idempotencyKey: string | undefined;
  /** The provider id the fake answered with. */
  id: string;
}

/**
 * Installs a fake email adapter that records every email it accepts. Call
 * `uninstall` after each test.
 */
export function installFakeEmail({ from = "BidLane <alerts@bidlane.test>" }: { from?: string | null } = {}) {
  const sent: SentEmail[] = [];
  const attempted: Array<Omit<SentEmail, "id">> = [];
  const failures: Error[] = [];
  let sender = from;
  let onSend: ((message: EmailMessage, idempotencyKey: string | undefined) => unknown) | null = null;

  const uninstall = installEmailAdapter({
    sender: () => sender,
    async send(message, idempotencyKey) {
      attempted.push({ message: structuredClone(message), idempotencyKey });
      await onSend?.(message, idempotencyKey);
      const failure = failures.shift();
      if (failure) throw failure;
      const id = `fake-email-${sent.length + 1}`;
      sent.push({ message: structuredClone(message), idempotencyKey, id });
      return id;
    },
  });

  return {
    /** Every email accepted, in order. */
    sent,
    /** The messages accepted, in order. */
    messages: () => sent.map((item) => item.message),
    /** Every send attempted, in order, including the ones made to fail. */
    attempted,
    /** Makes the next sends fail with these errors, one per send. */
    failNext(...errors: Error[]) {
      failures.push(...errors);
    },
    /** Runs `hook` at each send, before the email is accepted, to observe state at that moment. */
    onSend(hook: (message: EmailMessage, idempotencyKey: string | undefined) => unknown) {
      onSend = hook;
    },
    /** Sets the sender address; null makes email unconfigured. */
    setSender(value: string | null) {
      sender = value;
    },
    uninstall,
  };
}

export type FakeEmail = ReturnType<typeof installFakeEmail>;
