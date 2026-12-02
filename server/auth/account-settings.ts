import type { z } from "@/domain/schemas/zod";
import type { notificationPreferencesSchema, profileSchema } from "@/domain/schemas/account";
import { getNativeRepositories } from "@/server/platform/native-repositories";
import { checkOwnedAssets } from "@/server/uploads/uploaded-assets";

/** Saves the user's name and image. A new image must be the user's own profile upload. */
export async function updateProfile(user: { id: string; image?: string | null }, { name, image }: z.output<typeof profileSchema>) {
  const assets = await checkOwnedAssets({ userId: user.id, kind: "PROFILE", urls: image ? [image] : [], existingUrls: user.image ? [user.image] : [] });
  if (!assets.ok) return assets;
  return { ok: true as const, profile: await getNativeRepositories().users.updateProfile(user.id, { name, image: image || null }) };
}

/** Saves which Notification emails the user allows. */
export async function updateNotificationPreferences(userId: string, changes: z.output<typeof notificationPreferencesSchema>) {
  return { ok: true as const, preferences: await getNativeRepositories().users.updatePreferences(userId, changes) };
}
