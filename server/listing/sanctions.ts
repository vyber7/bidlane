import { sanctionSchema, type SanctionAction } from "@/domain/schemas/sanction";
import { runCommandTransaction } from "@/server/platform/command-transaction";
import { publishNotificationChanges, saveNotifications } from "@/server/notifications/notifications";
import { publishScheduleChange } from "@/server/auction/auction-opening";

export async function decideSanction(admin: string, request: SanctionAction) {
  const parsed = sanctionSchema.safeParse(request);
  if (!parsed.success) return { ok: false, reason: "invalid" } as const;
  const input = parsed.data;
  const result = await runCommandTransaction(
    async (tx) => {
      if (!(await tx.users.guardAdministrator(admin))) return { ok: false, reason: "not-admin" } as const;
      const change = await tx.sanctions.act(admin, input);
      if (!change) return { ok: false, reason: "stale" } as const;
      const { target, scope, at, id, listings, cancelled } = change;
      const users = await saveNotifications(tx, [
        {
          kind: "report",
          userId: target,
          eventKey: `sanction:${id}:${input.action}`,
          createdAt: at,
          title: input.action === "lift" ? "Account restriction lifted" : "Account restriction applied",
          message: cancelled.length
            ? `Scheduled starts cancelled for ${cancelled.join(", ")}. Choose new times when you can sell again.`
            : `Your ${scope} permissions changed. See your profile for current restrictions.`,
          tone: "neutral",
          href: "/account/profile#restrictions",
          actionLabel: "View Restrictions",
        },
      ]);
      return { ok: true, users, listings } as const;
    },
    {
      afterCommit: async ({ users, listings }) => {
        await Promise.all([
          publishNotificationChanges(users),
          ...listings.map((id) => publishScheduleChange(id, [])),
        ]);
      },
    },
  );
  return result.ok ? ({ ok: true } as const) : result;
}
