import { withNativeTransaction } from "./native-repositories";
import type { NativeRepositories } from "@/prisma/native/repositories";
import { isTransactionContention } from "@/prisma/native/transaction-errors";

/** The attempt and time limits every command transaction runs with. */
export const commandTransactionLimits = { maxAttempts: 3, timeoutMS: 5_000 } as const;

type Outcome = { ok: boolean };
type Success<T> = Extract<T, { ok: true }>;
export type Busy = { ok: false; reason: "busy" };

export type CommandTransactionOptions<T extends Outcome, C> = {
  /**
   * What contention means to this command, once the attempt or time limit is
   * reached. Answers "busy" by default.
   */
  onContention?: () => C | Promise<C>;
  /**
   * Work that must only follow a commit, such as Real-time updates. Runs once,
   * after the transaction committed with a success, never for a refusal.
   */
  afterCommit?: (success: Success<T>) => unknown;
};

/** Carries a refusal out of the transaction so the driver aborts it. */
class Refused<T> {
  constructor(readonly outcome: T) {}
}

const busy = (): Busy => ({ ok: false, reason: "busy" });

/**
 * Runs a command's transaction with the shared limits.
 *
 * The command returns its outcome. A refusal (`ok: false`) rolls back
 * everything the command wrote and is returned as is. Contention becomes the
 * command's own answer (`onContention`). Any other error, including a
 * duplicate key, is thrown to the caller. The command may run more than once,
 * so it must not publish anything itself: pass that work as `afterCommit`.
 */
export async function runCommandTransaction<T extends Outcome, C = Busy>(
  command: (tx: NativeRepositories) => Promise<T>,
  options: CommandTransactionOptions<T, C> = {},
): Promise<T | C> {
  let outcome: T;
  try {
    outcome = await withNativeTransaction(async (tx) => {
      const result = await command(tx);
      if (!result.ok) throw new Refused(result);
      return result;
    }, commandTransactionLimits);
  } catch (error) {
    if (error instanceof Refused) return error.outcome as T;
    if (isTransactionContention(error)) return (options.onContention ?? (busy as () => C))();
    throw error;
  }
  await options.afterCommit?.(outcome as Success<T>);
  return outcome;
}
