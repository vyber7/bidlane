import type { NewProblemReport, ReportAction } from "@/domain/schemas/problem-report";
import { checkAdmin } from "@/server/auth/admin";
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
  const saved = await getNativeRepositories().problemReports.act(admin.id, input, new Date());
  return saved ? { ok: true } as const : { ok: false, reason: "stale" } as const;
}
