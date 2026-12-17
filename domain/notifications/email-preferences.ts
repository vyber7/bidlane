import type { Models } from "@/prisma/v8/contract.d";

// Email preferences: one per emailable Notification kind. Each is either on by
// default or opt-in, and a stored value that is missing or null means its
// default, so adding a preference never needs a backfill. Any other value that
// is not a boolean reads as off: without a readable choice, BidLane does not
// email, and one User's corrupt field never fails another User's command, such
// as Saved search matching at Approval. To add a preference, add its default
// here and its field to the contract; the settings copy must follow.

/** Each Email preference and its default. */
export const defaultEmailPreferences = {
  outbidEmailsEnabled: true,
  endingSoonEmailsEnabled: true,
  reviewEmailsEnabled: true,
  auctionStartEmailsEnabled: false,
  savedSearchEmailsEnabled: false,
  completionEmailsEnabled: false,
  auctionResultEmailsEnabled: true,
} as const satisfies Record<string, boolean>;

/** The user preference flags that allow a kind's emails. */
export type EmailPreference = keyof typeof defaultEmailPreferences;
export type EmailPreferences = Record<EmailPreference, boolean>;

/** Every Email preference. */
export const emailPreferences = Object.keys(defaultEmailPreferences) as readonly EmailPreference[];

/** Whether one stored Email preference allows its emails: missing or null means its default, and a corrupt value means off. */
export function readEmailPreference(key: EmailPreference, value: unknown): boolean {
  if (value == null) return defaultEmailPreferences[key];
  return value === true;
}

/** Every Email preference of a stored User, with defaults for the ones it lacks. */
export function readEmailPreferences(stored: Partial<Record<EmailPreference, unknown>>): EmailPreferences {
  return Object.fromEntries(
    emailPreferences.map((key) => [key, readEmailPreference(key, stored[key])]),
  ) as EmailPreferences;
}

// Every Email preference must be a boolean field on the stored User.
type StoredUser = Models.unbound_User;
type NotStoredAsBoolean = {
  [K in EmailPreference]: K extends keyof StoredUser
    ? NonNullable<StoredUser[K]> extends boolean ? (boolean extends NonNullable<StoredUser[K]> ? never : K) : K
    : K;
}[EmailPreference];
const storedAsBoolean: [NotStoredAsBoolean] extends [never] ? true : NotStoredAsBoolean = true;
void storedAsBoolean;
