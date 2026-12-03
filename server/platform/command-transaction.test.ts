import { beforeEach, describe, expect, it, vi } from "vitest";
import { MongoServerError } from "mongodb";

const transaction = vi.hoisted(() => ({ fail: undefined as unknown, attempts: [] as unknown[] }));
// A fake transaction: it records what each attempt left committed, and loses it on a throw.
vi.mock("./native-repositories", () => ({
  withNativeTransaction: async (operation: (tx: unknown) => Promise<unknown>, options: unknown) => {
    transaction.attempts.push(options);
    if (transaction.fail) throw transaction.fail;
    return operation({});
  },
}));
import { commandTransactionLimits, runCommandTransaction } from "./command-transaction";
import { TransactionRetryLimitError } from "@/prisma/native/transaction-errors";

function labelled(error: MongoServerError, label: string) {
  error.addErrorLabel(label);
  return error;
}

beforeEach(() => {
  transaction.fail = undefined;
  transaction.attempts = [];
});

describe("command transaction", () => {
  it("runs every command with the shared attempt and time limits", async () => {
    await runCommandTransaction(async () => ({ ok: true }));
    expect(transaction.attempts).toEqual([{ maxAttempts: 3, timeoutMS: 5_000 }]);
    expect(commandTransactionLimits).toEqual({ maxAttempts: 3, timeoutMS: 5_000 });
  });

  it("runs post-commit work with the success, after commit", async () => {
    const published: unknown[] = [];
    const outcome = await runCommandTransaction(async () => ({ ok: true, id: "bid" }) as const, {
      afterCommit: (success) => { published.push(success.id); },
    });
    expect(outcome).toEqual({ ok: true, id: "bid" });
    expect(published).toEqual(["bid"]);
  });

  it("returns a refusal without running post-commit work", async () => {
    const afterCommit = vi.fn();
    const outcome = await runCommandTransaction(
      async () => ({ ok: false, reason: "stale" }) as { ok: true } | { ok: false; reason: "stale" },
      { afterCommit },
    );
    expect(outcome).toEqual({ ok: false, reason: "stale" });
    expect(afterCommit).not.toHaveBeenCalled();
  });

  it("answers contention as busy by default, or as the command names it", async () => {
    transaction.fail = new TransactionRetryLimitError();
    const afterCommit = vi.fn();
    expect(await runCommandTransaction(async () => ({ ok: true }), { afterCommit })).toEqual({ ok: false, reason: "busy" });
    expect(await runCommandTransaction(async () => ({ ok: true }), {
      onContention: async () => ({ ok: false, reason: "stale" }) as const,
    })).toEqual({ ok: false, reason: "stale" });
    transaction.fail = labelled(new MongoServerError({ message: "Write conflict", code: 112 }), "TransientTransactionError");
    expect(await runCommandTransaction(async () => ({ ok: true }))).toEqual({ ok: false, reason: "busy" });
    expect(afterCommit).not.toHaveBeenCalled();
  });

  it("does not hide a duplicate key as contention", async () => {
    const duplicate = labelled(new MongoServerError({ message: "E11000", code: 11000 }), "TransientTransactionError");
    transaction.fail = duplicate;
    await expect(runCommandTransaction(async () => ({ ok: true }))).rejects.toBe(duplicate);
  });

  it("does not answer an uncertain commit as contention", async () => {
    const uncertain = labelled(labelled(new MongoServerError({ message: "lost", code: 50 }), "TransientTransactionError"), "UnknownTransactionCommitResult");
    transaction.fail = uncertain;
    await expect(runCommandTransaction(async () => ({ ok: true }))).rejects.toBe(uncertain);
  });
});
