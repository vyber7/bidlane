import { randomBytes } from "node:crypto";
import { ObjectId, type ClientSession, type Db } from "mongodb";
import {
  scopes,
  type PreviewAccount,
  type Restriction,
  type SanctionAction,
  type Scope,
} from "@/domain/schemas/sanction";
import { clearedSchedule } from "./listing-guards";
import type { ReportDocument } from "./problem-reports";
import { isDuplicateKey, TransactionRetryLimitError } from "./transaction-errors";

type Decision = {
  _id: string;
  target: string;
  scope: Scope;
  report: string;
  participants: string[];
  role: PreviewAccount["role"];
  grounds: string;
  message: string;
  at: Date;
  admin: string;
  end: Date | null;
  cancelled: string[];
  lift?: { admin: string; at: Date; grounds: string };
};
type Gate = { _id: string; write: ObjectId; revision?: string; decision?: string; end?: Date | null };
function active(gate: Gate | null, now: Date) {
  return !!gate?.decision && (!gate.end || gate.end > now);
}
export function sanctionRepository(db: Db, session?: ClientSession) {
  const gates = db.collection<Gate>("AccountGate");
  const decisions = db.collection<Decision>("AccountSanction");
  const key = (target: string, scope: Scope) => target + ":" + scope;
  // Both the protected action and the decision must write the same document.
  // Reading standing from a snapshot alone would allow both transactions to commit.
  async function lock(target: string, scope: Scope) {
    if (!session?.inTransaction()) throw new Error("Account guard requires a transaction");
    try {
      return await gates.findOneAndUpdate(
        { _id: key(target, scope) },
        { $set: { write: new ObjectId() } },
        { session, upsert: true, returnDocument: "after" },
      );
    } catch (error) {
      if (isDuplicateKey(error)) throw new TransactionRetryLimitError();
      throw error;
    }
  }
  async function preview(admin: string, report: string): Promise<PreviewAccount[] | null> {
    const actor = new ObjectId(admin);
    const source = await db.collection<ReportDocument>("ProblemReport").findOne(
      {
        _id: report,
        status: "resolved",
        reporterId: { $ne: actor },
        counterpartyId: { $ne: actor },
      },
      { session },
    );
    if (!source) return null;
    const accounts: PreviewAccount[] = [];
    for (const id of [source.reporterId, source.counterpartyId]) {
      const target = id.toHexString();
      const user = await db
        .collection("User")
        .findOne({ _id: id }, { session, projection: { name: 1, email: 1 } });
      if (!user) return null;
      const role = id.equals(source.reporterId) ? source.role : source.role === "buyer" ? "seller" : "buyer";
      const account: PreviewAccount = {
        id: target,
        name: user.name || user.email || target,
        role,
        schedules: [],
        active: [],
        revisions: { bidding: null, selling: null },
      };
      for (const scope of scopes) {
        const gate = await gates.findOne({ _id: key(target, scope) }, { session });
        account.revisions[scope] = gate?.revision ?? null;
        if (active(gate, new Date())) account.active.push(scope);
      }
      account.schedules = await db
        .collection("Listing")
        .find(
          { userId: id, status: "UPCOMING", scheduleId: { $type: "string" } },
          { session, projection: { scheduleId: 1, year: 1, make: 1, model: 1 } },
        )
        .sort({ _id: 1 })
        .map((row) => ({
          key: String(row.scheduleId),
          title: `${row.year} ${row.make} ${row.model} (${row._id})`,
        }))
        .toArray();
      accounts.push(account);
    }
    return accounts;
  }
  return {
    preview,
    async history(admin: string, offset: number, limit: number) {
      return decisions
        .find({ participants: { $ne: admin } }, { session })
        .sort({ at: -1, _id: -1 })
        .skip(offset)
        .limit(limit)
        .toArray();
    },
    async allowed(target: string, scope: Scope) {
      return !active(await lock(target, scope), new Date());
    },
    async current(target: string): Promise<Restriction[]> {
      const now = new Date();
      return decisions
        .find(
          { target, lift: { $exists: false }, $or: [{ end: null }, { end: { $gt: now } }] },
          { session, projection: { scope: 1, end: 1, message: 1, cancelled: 1 } },
        )
        .map((row) => ({
          id: row._id,
          scope: row.scope,
          message: row.message,
          end: row.end?.toISOString() ?? null,
          cancelled: row.cancelled,
        }))
        .toArray();
    },
    async act(admin: string, input: SanctionAction) {
      if (input.action === "lift") {
        const decision = input.decision;
        const row = await decisions.findOne(
          { _id: decision, participants: { $ne: admin }, lift: { $exists: false } },
          { session },
        );
        if (!row) return null;
        const { target, scope } = row;
        const gate = await lock(target, scope);
        const at = new Date();
        if (gate?.decision !== decision || !active(gate, at)) return null;
        await decisions.updateOne(
          { _id: decision },
          { $set: { lift: { admin, at, grounds: input.grounds } } },
          { session },
        );
        await gates.updateOne(
          { _id: gate._id },
          { $unset: { decision: "", end: "" }, $set: { revision: randomBytes(12).toString("hex") } },
          { session },
        );
        return { target, scope, at, id: input.decision, listings: [] as string[], cancelled: [] as string[] };
      }
      const accounts = await preview(admin, input.report);
      const account = accounts?.find((a) => a.id === input.target);
      if (!accounts || !account) return null;
      const { target, scope, grounds, message, report } = input;
      const gate = await lock(target, scope);
      const at = new Date(),
        end = input.end ? new Date(input.end) : null;
      if (!gate || active(gate, at) || (gate.revision ?? null) !== input.revision || (end && end <= at))
        return null;
      const schedules = scope === "selling" ? account.schedules : [];
      if (schedules.length !== input.schedules.length || schedules.some((s, i) => s.key !== input.schedules[i]))
        return null;
      const listings: string[] = [];
      if (schedules.length) {
        const filter = {
          userId: new ObjectId(target),
          status: "UPCOMING",
          scheduleId: { $in: [...input.schedules] },
        };
        listings.push(
          ...(await db
            .collection("Listing")
            .find(filter, { session, projection: { _id: 1 } })
            .map((row) => row._id.toHexString())
            .toArray()),
        );
        const result = await db
          .collection("Listing")
          .updateMany(filter, { $set: { ...clearedSchedule, updatedAt: at } }, { session });
        if (result.matchedCount !== schedules.length) return null;
      }
      const decision = randomBytes(12).toString("hex");
      const cancelled = schedules.map((s) => s.title);
      await decisions.insertOne(
        {
          _id: decision,
          target,
          scope,
          grounds,
          message,
          report,
          admin,
          at,
          end,
          role: account.role,
          participants: accounts.map((a) => a.id),
          cancelled,
        },
        { session },
      );
      await gates.updateOne(
        { _id: gate._id },
        { $set: { decision, revision: randomBytes(12).toString("hex"), end } },
        { session },
      );
      return { target, scope, at, id: decision, listings, cancelled };
    },
  };
}
