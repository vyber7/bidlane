import bcrypt from "bcrypt";
import type { z } from "@/domain/schemas/zod";
import type { registrationSchema } from "@/domain/schemas/account";
import { isDuplicateKey } from "@/prisma/native/transaction-errors";
import { getNativeRepositories } from "@/server/platform/native-repositories";
import { type AbuseLimitRejection, checkAbuseLimit } from "@/server/quotas/abuse-limits";
import { checkEmailAvailable, type EmailRejection } from "./email-identity";

export type RegistrationOutcome = { ok: true; id: string } | ({ ok: false } & (EmailRejection | AbuseLimitRejection));

/** Creates a password account. Refused when the email is taken or the registration quota refuses it. */
export async function register({ name, email, password }: z.output<typeof registrationSchema>): Promise<RegistrationOutcome> {
  const quota = await checkAbuseLimit("registration", email);
  if (!quota.ok) return quota;
  const available = await checkEmailAvailable(email);
  if (!available.ok) return available;

  const hashedPassword = await bcrypt.hash(password, 12);
  try {
    const user = await getNativeRepositories().users.create({ name, email: available.email, hashedPassword });
    return { ok: true, id: user.id };
  } catch (error) {
    // The unique email index arbitrates concurrent signups.
    if (isDuplicateKey(error)) return { ok: false, reason: "email-taken" };
    throw error;
  }
}
