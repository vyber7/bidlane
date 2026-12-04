import type { NativeRepositories } from "@/prisma/native/repositories";
import { isDuplicateKey } from "@/prisma/native/transaction-errors";
import { runCommandTransaction, type Busy } from "./command-transaction";

/**
 * A command's write under the user's Idempotency-Key: the key names at most
 * one committed write, which a repeated request replays instead of writing
 * again. The command supplies the steps; `runKeyedWrite` owns their order,
 * the once-per-request admission, the duplicate-key retries and publishing
 * only what is new.
 */
export interface KeyedWrite<Previous, Replay extends object, Written extends object, Refusal extends object> {
  /** Reads the write already committed under this request's key, if any. */
  findPrevious(tx: NativeRepositories): Promise<Previous | null>;
  /**
   * Compares the request with the write committed under its key: the same
   * request replays it, a different one is refused (key-reused).
   */
  compare(previous: Previous): ({ ok: true } & Replay) | ({ ok: false } & Refusal);
  /**
   * Admission, such as the abuse quota. Runs only for a write new to its key,
   * and at most once per request however often the transaction runs, so its
   * own writes stay outside the transaction and a refused write still counts.
   */
  admit(): Promise<Refusal | null>;
  /** Makes the new write inside the transaction. */
  write(tx: NativeRepositories): Promise<({ ok: true } & Written) | ({ ok: false } & Refusal)>;
  /** Best-effort work after a new write commits, such as Real-time updates. Never runs for a replay. */
  afterCommit?(written: { ok: true; replayed: false } & Written): unknown;
}

export type KeyedWriteOutcome<Replay, Written, Refusal> =
  | ({ ok: true; replayed: true } & Replay)
  | ({ ok: true; replayed: false } & Written)
  | ({ ok: false } & Refusal)
  | Busy;

/** A same-key race is reread this many times before the request answers busy. */
const MAX_KEY_ATTEMPTS = 3;

export async function runKeyedWrite<Previous, Replay extends object, Written extends object, Refusal extends object>(
  command: KeyedWrite<Previous, Replay, Written, Refusal>,
): Promise<KeyedWriteOutcome<Replay, Written, Refusal>> {
  type Success = ({ ok: true; replayed: true } & Replay) | ({ ok: true; replayed: false } & Written);
  let admission: Promise<Refusal | null> | undefined;
  const admit = () => admission ??= command.admit();

  // A same-key race loses on the unique index and needs a new transaction to
  // read the winner; the index remains the final guard. Never retry an
  // unknown commit: it is thrown to the caller.
  for (let attempt = 1; ; attempt++) {
    try {
      return await runCommandTransaction(async (tx): Promise<Success | ({ ok: false } & Refusal)> => {
        const previous = await command.findPrevious(tx);
        if (previous) {
          const compared = command.compare(previous);
          return compared.ok ? { ...compared, ok: true, replayed: true } : compared;
        }
        const refused = await admit();
        if (refused) return { ...refused, ok: false };
        const written = await command.write(tx);
        return written.ok ? { ...written, ok: true, replayed: false } : written;
      }, {
        afterCommit: (success) => {
          const committed = success as Success;
          return committed.replayed ? undefined : command.afterCommit?.(committed);
        },
      });
    } catch (error) {
      if (!isDuplicateKey(error)) throw error;
      if (attempt === MAX_KEY_ATTEMPTS) return { ok: false, reason: "busy" };
    }
  }
}
