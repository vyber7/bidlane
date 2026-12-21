# Abuse controls and input limits

Authentication and mutation budgets use atomic counters in MongoDB `AbuseQuota`,
shared across application instances. Counters expire at fixed UTC window
boundaries and expired buckets are removed during requests. Subject keys are
HMACs made with `NEXTAUTH_SECRET`; email addresses and IP addresses are not
stored. Email quota identities trim whitespace and ignore case. Password login
tries the exact trimmed address first for legacy compatibility, then accepts a
case-insensitive match only when it identifies one account. New password and
OAuth accounts store lowercase emails and reject case-insensitive matches against
existing accounts. See [email identity and legacy accounts](email-identity.md).

| Action | Per account/address | Across the application |
| --- | --- | --- |
| Password login | 10 attempts per 15 minutes | 100 per minute, 1,000 per hour |
| Registration | 3 attempts per hour | 10 per minute, 100 per hour |
| Bidder SMS send | 5 per hour per account and destination | 30 per minute, 300 per hour |
| Bidder SMS check | 10 per 10 minutes per account and destination | 100 per minute, 1,000 per hour |
| New bid | 30 attempts per minute | 600 per minute |
| Comment | 5 attempts per minute, 30 per hour | 120 per minute |

Login and registration enforce quotas before bcrypt work or account writes.
Failed logins, duplicate registrations, and rejected new bids consume attempts;
credential validation happens before quota allocation. New bids and comments
are keyed writes (`server/platform/keyed-write.ts`): the quota is checked inside
the transaction callback, after the lookup of the request's `Idempotency-Key`,
while its writes still go outside the transaction, so a refused bid or comment
still counts. A replay of a write already committed under its key is never
charged. A quota/database/configuration failure closes the action
with `503`; exhausted budgets return `429` with `Retry-After`. JSON login responses
also retain the URL envelope required by NextAuth's browser client. Ordinary
NextAuth form callbacks retain their error redirects. OAuth login
does not use the password-login budget.

Global budgets bound address/account rotation without relying on untrusted
forwarding headers. They can also throttle legitimate users during an attack;
monitor traffic and adjust `server/quotas/abuse-limits.ts` to expected volume. These
application budgets complement hosting-level network/request protection.

Quota admission first checks shared budgets without incrementing them, then
atomically consumes every subject budget before charging shared budgets.
Requests already blocked by an account/address limit do not spend other users'
allowances. The initial shared check avoids creating new subject buckets when
the application is already at capacity; final atomic increments still enforce
global caps if concurrent requests pass that check. In-flight requests can
consume subject attempts before discovering that shared capacity was taken.
Uploads, contact messages, and password recovery use the same admission order.

All application JSON readers count actual streamed bytes with a 256 KiB default
cap. Smaller limits apply to registration (8 KiB), bids (4 KiB), and comments
(32 KiB). NextAuth POSTs accept at most 16 KiB before either JSON or URL-encoded
parsing; Pusher authorization forms accept 4 KiB. `Content-Length` is not trusted
for enforcement. Cloudinary uploads keep their separate strict 4 MB file policy.

Comments accept up to 4,000 characters and optional attachment URLs up to 2,048.
Registration names accept 60 characters and emails 254. New passwords require
at least 12 characters; all password inputs are limited to bcrypt's 72 UTF-8
bytes. Existing short passwords remain usable at sign-in. Published listing text uses the
same make/model (100), location (200), and description (10,000) limits as drafts.
Existing saved content is not rewritten.

Bidder SMS sends and checks use the normalized international number and account
ID as separate hashed subjects. Each send reserves a 60-second cooldown on
the account and consumes the submitted revision before contacting Twilio.
A delayed retry of that revision cannot send a second text. If delivery fails,
refresh Profile before requesting a new text. A previous code can still be
checked until a successful resend replaces the challenge or Twilio expires it.
A changed phone invalidates its pending challenge and verification. A new bid
requires completed [bidder registration](../README.md#bidder-registration)
after cutover. Previously accepted bids can always be retried with the same key.

New bids and new listing submissions require the current database user's
`emailVerified` value. Existing and new OAuth accounts also use the verification
flow when that value is absent; social sign-in alone does not backfill it.
Users can request verification in **Account → Profile**. Unverified users can
still sign in, browse, comment, upload, save/edit private drafts, and manage
existing listings. Previously accepted bid retries and already-published draft
retries return their original result without creating another bid/listing.
Transaction contention retries consume a new-bid quota once per HTTP request.
Transaction contention retries consume a comment quota once per HTTP request,
and a replayed comment consumes none. Two concurrent requests with the same key can both be charged before
one loses on the unique key index and replays the other's write. This race is
rare and accepted for bids and comments alike; the quota is not refunded.

Before deployment, configure the existing `NEXTAUTH_SECRET`, verification email
settings (`RESEND_API_KEY`, `EMAIL_FROM`, `NEXTAUTH_URL`), and production database.
Follow the [Prisma 8 production cutover procedure](prisma-8-production-cutover.md),
including the native `AbuseQuota` index inventory, backup/rehearsal, and guarded
adoption. Deploy the app and emitted contract together (`npm run build` emits it).
Verify real email delivery before enabling the
new bidding/submission requirement. No existing account is marked verified
automatically. Automated checks exercise real NextAuth callback/CSRF behavior
with mocked database and password comparison; production database contention,
email delivery, and hosting behavior still need normal deployment smoke checks.
