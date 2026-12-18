import { checkAdmin } from "@/server/auth/admin";
import { getNativeRepositories } from "@/server/platform/native-repositories";

export async function getSanctions(page: number, report?: string) {
  const access = await checkAdmin();
  if (!access.ok) return null;
  const { sanctions } = getNativeRepositories();
  const accounts = report ? await sanctions.preview(access.user.id, report) : null;
  if (report && !accounts) return null;
  const rows = await sanctions.history(access.user.id, (page - 1) * 20, 21);
  return { accounts, rows: rows.slice(0, 20), more: rows.length > 20 };
}

export function currentRestrictions(userId: string) {
  return getNativeRepositories().sanctions.current(userId);
}
