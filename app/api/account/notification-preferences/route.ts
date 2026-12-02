import { notificationPreferencesSchema } from "@/domain/schemas/account";
import { updateNotificationPreferences } from "@/server/auth/account-settings";
import { route } from "@/app/api/route-adapter";

export const PATCH = route({
  signIn: "user",
  body: { schema: notificationPreferencesSchema },
  run: ({ user, body }) => updateNotificationPreferences(user.id, body),
  refusals: {},
  respond: ({ preferences }) => Response.json(preferences),
  failure: {
    event: "notification.preferences_failed",
    message: "Unable to save email preferences",
    context: ({ user }) => ({ userId: user?.id }),
  },
});
