import { profileSchema } from "@/domain/schemas/account";
import { updateProfile } from "@/server/auth/account-settings";
import { assetRefusals } from "@/app/api/asset-refusals";
import { route } from "@/app/api/route-adapter";

export const PATCH = route({
  signIn: "user",
  body: { schema: profileSchema },
  run: ({ user, body }) => updateProfile(user, body),
  refusals: { ...assetRefusals },
  respond: ({ profile }) => Response.json(profile),
  failure: {
    event: "account.profile_update_failed",
    message: "Unable to update profile",
    context: ({ user }) => ({ userId: user?.id }),
  },
});
