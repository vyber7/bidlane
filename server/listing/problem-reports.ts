import type { NewProblemReport, ReportAction } from "@/domain/schemas/problem-report";
import { resolutionNotification } from "@/domain/notifications/notifications";
import { checkAdmin } from "@/server/auth/admin";
import { publishNotificationChanges, saveNotifications } from "@/server/notifications/notifications";
import { runCommandTransaction } from "@/server/platform/command-transaction";
import { getNativeRepositories } from "@/server/platform/native-repositories";

export async function submitProblemReport(listingId: string, userId: string, input: NewProblemReport) {
  const report = await getNativeRepositories().problemReports.submit(listingId, userId, input, new Date());
  if (typeof report === "string") return { ok: false, reason: report } as const;
  return { ok: true, report } as const;
}

export async function getReportQueue(page: number, resolved: boolean) {
  const access = await checkAdmin();
  if (!access.ok) return access;
  const size = 15;
  const rows = await getNativeRepositories().problemReports.queue(access.user.id, resolved, (page - 1) * size, size + 1);
  return { ok: true, reports: rows.slice(0, size), hasMore: rows.length > size } as const;
}

export async function updateProblemReport(admin: { id: string; role?: string | null }, input: ReportAction) {
  if (admin.role !== "ADMIN") return { ok: false, reason: "not-admin" } as const;
  const now = new Date();
  const result = await runCommandTransaction(async tx => {
    const report = await tx.problemReports.act(admin.id, input, now);
    if (!report) return { ok: false, reason: "stale" } as const;
    const users = input.action === "resolve"
      ? await saveNotifications(tx, [resolutionNotification(report, now)])
      : [];
    return { ok: true, users } as const;
  }, {
    afterCommit: ({ users }) => publishNotificationChanges(users),
  });
  return result.ok ? { ok: true } as const : result;
}
