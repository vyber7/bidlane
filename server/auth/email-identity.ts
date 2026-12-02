import { getNativeRepositories } from "@/server/platform/native-repositories";
import { normalizeEmail } from "@/domain/utils/email";
import { registrationSchema } from "@/domain/schemas/account";

/** Include legacy mixed-case records without rewriting their session/proof bindings. */
export function findUsersByEmailIdentity(email: string) {
  return getNativeRepositories().users.emailMatches(normalizeEmail(email));
}

export type EmailRejection = { reason: "invalid-email"; message: string } | { reason: "email-taken" };
export type EmailOutcome = { ok: true; email: string } | ({ ok: false } & EmailRejection);

/** Whether a new account may use the email, and the canonical value it must store. */
export async function checkEmailAvailable(email: string): Promise<EmailOutcome> {
  // Use the same ASCII email grammar for password and OAuth account creation.
  // This also keeps JS normalization and MongoDB's case-insensitive match aligned.
  const canonical = registrationSchema.shape.email.safeParse(email);
  if (!canonical.success) return { ok: false, reason: "invalid-email", message: canonical.error.issues[0].message };
  if (await getNativeRepositories().users.emailExists(canonical.data)) return { ok: false, reason: "email-taken" };
  // Every new writer must persist this value. User.email's existing unique index
  // then arbitrates concurrent password/OAuth signups, even if both checks pass.
  return { ok: true, email: canonical.data };
}
