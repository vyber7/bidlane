import { beforeEach, describe, expect, it, vi } from "vitest";
import { MongoServerError } from "mongodb";

const transaction = vi.hoisted(() => ({ run: vi.fn() }));
vi.mock("./native-repositories", () => ({ withNativeTransaction: transaction.run }));

import { runKeyedWrite, type KeyedWrite } from "./keyed-write";

// A keyed write is a user's write under their Idempotency-Key. These tests
// drive the shape every keyed command shares: replay lookup, once-per-request
// admission, duplicate-key rereads and publishing only new writes.

type Stored = { body: string };
type Refusal = { reason: "key-reused" } | { reason: "rate-limited"; retryAfter: number } | { reason: "busy" };

const duplicateKey = () => new MongoServerError({ message: "race", code: 11000 });
const unknownCommit = () => new MongoServerError({ message: "uncertain", code: 11000, errorLabels: ["UnknownTransactionCommitResult"] });

let committed: Stored | null;
let published: Stored[];
let admissions: number;
let refusal: Refusal | null;

function write(body = "hello"): KeyedWrite<Stored, { stored: Stored }, { stored: Stored }, Refusal> {
  return {
    findPrevious: async () => committed,
    compare: (previous) => previous.body === body ? { ok: true, stored: previous } : { ok: false, reason: "key-reused" },
    admit: async () => { admissions++; return refusal; },
    write: async () => ({ ok: true, stored: { body } }),
    afterCommit: ({ stored }) => { published.push(stored); },
  };
}

beforeEach(() => {
  committed = null;
  published = [];
  admissions = 0;
  refusal = null;
  transaction.run.mockReset().mockImplementation(async (operation: (tx: unknown) => Promise<unknown>) => operation({}));
});

describe("keyed write", () => {
  it("admits, writes and publishes a write new to its key", async () => {
    await expect(runKeyedWrite(write())).resolves.toEqual({ ok: true, replayed: false, stored: { body: "hello" } });
    expect(admissions).toBe(1);
    expect(published).toEqual([{ body: "hello" }]);
  });

  it("replays the write already committed under the key without admitting or publishing", async () => {
    committed = { body: "hello" };
    await expect(runKeyedWrite(write())).resolves.toEqual({ ok: true, replayed: true, stored: { body: "hello" } });
    expect(admissions).toBe(0);
    expect(published).toEqual([]);
  });

  it("returns the command's refusal of a key reused for a different write", async () => {
    committed = { body: "hello" };
    await expect(runKeyedWrite(write("goodbye"))).resolves.toEqual({ ok: false, reason: "key-reused" });
    expect(admissions).toBe(0);
  });

  it("refuses a new write its admission refuses, without writing", async () => {
    refusal = { reason: "rate-limited", retryAfter: 30 };
    const command = { ...write(), write: vi.fn() };
    await expect(runKeyedWrite(command)).resolves.toEqual({ ok: false, reason: "rate-limited", retryAfter: 30 });
    expect(command.write).not.toHaveBeenCalled();
    expect(published).toEqual([]);
  });

  it("rereads a duplicate key in a new transaction and replays the winner, admitting once", async () => {
    transaction.run.mockImplementationOnce(async (operation: (tx: unknown) => Promise<unknown>) => {
      await operation({});
      committed = { body: "hello" };
      throw duplicateKey();
    });
    await expect(runKeyedWrite(write())).resolves.toEqual({ ok: true, replayed: true, stored: { body: "hello" } });
    expect(transaction.run).toHaveBeenCalledTimes(2);
    expect(admissions).toBe(1);
    expect(published).toEqual([]);
  });

  it("gives up as busy after three duplicate-key attempts", async () => {
    transaction.run.mockRejectedValue(duplicateKey());
    await expect(runKeyedWrite(write())).resolves.toEqual({ ok: false, reason: "busy" });
    expect(transaction.run).toHaveBeenCalledTimes(3);
  });

  it("never reruns a transaction whose commit result is unknown", async () => {
    transaction.run.mockRejectedValue(unknownCommit());
    await expect(runKeyedWrite(write())).rejects.toThrow("uncertain");
    expect(transaction.run).toHaveBeenCalledTimes(1);
    expect(published).toEqual([]);
  });
});
