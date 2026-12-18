import { Long, ObjectId, type ClientSession, type Db } from "mongodb";
import { isFailureCategory, type FailureCategory } from "@/domain/listing/handoff-failure";
import { transactionAccess } from "@/domain/listing/listing-capabilities";
import { listingTitle } from "@/domain/listing/listing-display";
import { canReportCategory, type ProblemReport } from "@/domain/listing/problem-report";
import { soldAuction, type TransactionRole } from "@/domain/listing/transaction-completion";
import type { NewProblemReport, ReportAction } from "@/domain/schemas/problem-report";
import { isDuplicateKey } from "./transaction-errors";

type FailureReason = { reportId: string; category: FailureCategory; explanation: string };
type HistoryActor = { adminId: ObjectId; at: Date };
type ReportHistory = HistoryActor & (
  | { action: Exclude<ReportAction["action"], "resolve-and-declare-failure">; note?: string; failure?: never }
  | { action: "resolve"; failure: FailureReason; note?: never }
);

/** Build both records from one decision. Only the originating report holds the private reason. */
export function failureDecision({ adminId, at, reportId, category, explanation }: HistoryActor & FailureReason) {
  if (!isFailureCategory(category)) throw new Error("Invalid failure category");
  if (!explanation.trim()) throw new Error("A failure explanation is required");
  return {
    listing: { handoffFailedAt: at, handoffFailureCategory: category },
    history: {
      action: "resolve", adminId, at, failure: { reportId, category, explanation: explanation.trim() },
    } satisfies ReportHistory,
  };
}

export type ReportDocument = Omit<NewProblemReport, "number"> & {
  number: Long | number;
  _id: string;
  listingId: ObjectId;
  reporterId: ObjectId;
  counterpartyId: ObjectId;
  role: TransactionRole;
  vehicle: string;
  createdAt: Date;
  status: ProblemReport["status"];
  history: ReportHistory[];
  resolution?: string;
  resolvedAt?: Date;
};

function reporterView(row: ReportDocument): ProblemReport {
  return {
    listingId: row.listingId.toHexString(), number: Number(row.number), category: row.category,
    description: row.description, status: row.status, createdAt: row.createdAt.toISOString(),
    resolution: row.resolution ?? null, resolvedAt: row.resolvedAt?.toISOString() ?? null,
  };
}

export function problemReportRepository(database: Db, session?: ClientSession) {
  const reports = database.collection<ReportDocument>("ProblemReport");
  // Administrators involved in a sale cannot see or manage either party's case.
  const independent = (adminId: ObjectId) => ({ reporterId: { $ne: adminId }, counterpartyId: { $ne: adminId } });

  return {
    async submit(id: string, userId: string, input: NewProblemReport, now: Date) {
      const listingId = new ObjectId(id), reporterId = new ObjectId(userId);
      const listing = await database.collection<{
        status: string; result: string | null; userId: ObjectId; highestBidderId?: ObjectId | null;
        year: number; make: string; model: string;
      }>("Listing").findOne({ _id: listingId }, {
        session, projection: { status: 1, result: 1, userId: 1, highestBidderId: 1, year: 1, make: 1, model: 1 },
      });
      if (!(listing?.userId instanceof ObjectId) || !(listing.highestBidderId instanceof ObjectId)) return "not-found";
      const access = transactionAccess({
        status: listing.status, result: listing.result,
        userId: listing.userId.toHexString(), highestBidderId: listing.highestBidderId.toHexString(),
      }, reporterId.toHexString());
      if (!access?.canReport) return "not-found";
      if (!canReportCategory(access.role, input.category)) return "invalid-category";

      // A resolved report is immutable. Its successor has exactly one possible
      // key, even across tabs and retries that arrive after resolution.
      const key = (number: number) => `${listingId}:${reporterId}:${number}`;
      if (input.number > 1 && !await reports.findOne({ _id: key(input.number - 1), status: "resolved" }, { session, projection: { _id: 1 } })) {
        return "conflict";
      }
      const row: ReportDocument = {
        ...input, number: Long.fromNumber(input.number), _id: key(input.number),
        listingId, reporterId, role: access.role,
        counterpartyId: access.role === "buyer" ? listing.userId : listing.highestBidderId,
        vehicle: listingTitle({ year: listing.year, make: listing.make, model: listing.model }),
        createdAt: now, status: "open", history: [],
      };
      try {
        await reports.insertOne(row, { session });
        return reporterView(row);
      } catch (error) {
        if (!isDuplicateKey(error)) throw error;
        const previous = await reports.findOne({ _id: row._id }, { session });
        if (previous?.category !== input.category || previous.description !== input.description) return "conflict";
        return reporterView(previous);
      }
    },

    async forReporter(userId: string, listingIds: string[]) {
      if (!listingIds.length) return [];
      return reports.find({
        reporterId: new ObjectId(userId), listingId: { $in: listingIds.map(id => new ObjectId(id)) },
      }, { session, projection: { history: 0, counterpartyId: 0 } }).sort({ number: -1 }).map(reporterView).toArray();
    },

    async queue(adminId: string, resolved: boolean, offset: number, limit: number, report?: string) {
      const rows = await reports.find({
        ...(report ? { _id: report } : {}), ...independent(new ObjectId(adminId)), status: resolved ? "resolved" : { $in: ["open", "reviewing"] },
      }, { session }).sort(resolved ? { resolvedAt: -1, _id: -1 } : { createdAt: 1, _id: 1 }).skip(offset).limit(limit).toArray();
      const ids = rows.flatMap(row => [row.reporterId, row.counterpartyId, ...row.history.map(entry => entry.adminId)]);
      const contacts = await database.collection<{ name?: string; email?: string }>("User")
        .find({ _id: { $in: ids } }, { session, projection: { name: 1, email: 1 } }).toArray();
      const users = new Map(contacts.map(user => [user._id.toHexString(), { name: user.name ?? null, email: user.email ?? null }]));
      const contact = (id: ObjectId) => users.get(id.toHexString()) ?? { name: null, email: null };
      const failed = new Set((await database.collection("Listing").find({
        _id: { $in: rows.map(row => row.listingId) }, handoffFailedAt: { $type: "date" },
      }, { session, projection: { _id: 1 } }).toArray()).map(listing => listing._id.toHexString()));
      return rows.map(row => ({
        ...reporterView(row), id: row._id, vehicle: row.vehicle, role: row.role,
        reporter: contact(row.reporterId), counterparty: contact(row.counterpartyId),
        handoffFailed: failed.has(row.listingId.toHexString()),
        history: row.history.map(entry => ({
          action: entry.action, note: entry.note, at: entry.at.toISOString(),
          admin: contact(entry.adminId).name || entry.adminId.toHexString(),
          // The decision is immutable and visible only in this independent-administrator queue.
          ...(entry.failure ? { failure: { category: entry.failure.category, explanation: entry.failure.explanation } } : {}),
        })),
      }));
    },

    async act(userId: string, input: ReportAction, now: Date) {
      const adminId = new ObjectId(userId);
      const declaring = input.action === "resolve-and-declare-failure";
      if (declaring && !session?.inTransaction()) throw new Error("Declaration requires a transaction");
      const decision = declaring ? failureDecision({
        adminId, at: now, reportId: input.id, category: input.category, explanation: input.explanation,
      }) : null;
      const history: ReportHistory = declaring ? decision!.history : {
        adminId, action: input.action, at: now,
        ...(input.action === "note" ? { note: input.note } : {}),
      };
      const report = await reports.findOneAndUpdate({
        _id: input.id, ...independent(adminId), history: { $size: input.revision },
        status: input.action === "review" ? "open" : { $in: ["open", "reviewing"] },
      }, {
        $set: declaring || input.action === "resolve"
          ? { status: "resolved", resolution: input.resolution, resolvedAt: now }
          : { status: "reviewing" },
        $push: { history },
      }, {
        session,
        projection: { reporterId: 1, counterpartyId: 1, role: 1, listingId: 1, number: 1, vehicle: 1 },
      });
      if (!report) return null;
      if (decision) {
        // Null leaves the report update above pending: the caller must abort the transaction.
        // runCommandTransaction does so for every refusal.
        const { listingId, reporterId, counterpartyId, role } = report;
        if (reporterId.equals(counterpartyId) || (role !== "buyer" && role !== "seller") ||
            input.id !== `${listingId}:${reporterId}:${report.number}`) return null;
        const result = await database.collection("Listing").updateOne({
          _id: listingId, ...soldAuction, handoffFailedAt: null,
          userId: role === "seller" ? reporterId : counterpartyId,
          highestBidderId: role === "buyer" ? reporterId : counterpartyId,
        }, { $set: {
          ...decision.listing, completionReminderDueAt: null, completionReminderClaimedFor: null,
        } }, { session });
        if (!result.matchedCount) return null;
      }
      return {
        ...(decision ? { counterpartyId: report.counterpartyId.toHexString() } : {}),
        reporterId: report.reporterId.toHexString(), listingId: report.listingId.toHexString(),
        number: Number(report.number), vehicle: report.vehicle,
      };
    },
  };
}
