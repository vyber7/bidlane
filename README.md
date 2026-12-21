# BidLane

BidLane is a vehicle auction app built with Next.js, React, TypeScript, and MongoDB. Buyers can browse upcoming, live, and past auctions, follow listings, and bid with live updates. Sellers can submit vehicles, manage photos, and run auctions from their accounts.

## Features

- **Scheduled starts:** Sellers can open bidding immediately or choose a future start. Buyers see the countdown and can watch for a reminder.
- **Auction browsing:** Share URL-based search, status filters, and sorting by newest, ending soon, bid amount, or mileage; view photo galleries and follow live countdowns.
- **Home page spotlight:** Feature vehicle photography with live auction, upcoming listing, and past result fallbacks, plus watchlist controls.
- **Live bidding:** Pusher broadcasts bids, auction status changes, comments, and countdown extensions.
- **Seller tools:** Submit vehicle specifications, service history, modifications, and known flaws through a guided details → condition → photos → preview flow; set reserve prices, manage photos, and start auctions with a starting bid, bid increment, and end time.
- **Accounts:** Email/password registration and sign-in, plus GitHub and Google OAuth.
- **Personal dashboards:** Manage listings and watchlists, review bids and wins, edit profiles, and view saved auction activity notifications with read status shared across devices and a live unread badge. Set separate email preferences for listing reviews, outbid notifications, ending-soon reminders, auction starts and results, and handoff updates.
- **Post-auction coordination:** Buyers and sellers can find sold auction results and counterparty contact details under **Account → Purchases & sales**, with guidance for agreeing payment, paperwork, and pickup. The existing `/account/shipments` URL remains valid for saved links and notifications.
- **Responsive interface:** Tailwind CSS styling for desktop and mobile layouts.

## Stack

| Area              | Technology                                          |
| ----------------- | --------------------------------------------------- |
| Application       | Next.js 16 App Router, React 19, TypeScript         |
| Styling and forms | Tailwind CSS 3, React Hook Form, React Icons        |
| Database          | MongoDB with Prisma 8 and native repositories |
| Authentication    | NextAuth.js 4, native MongoDB adapter, bcrypt, JWT sessions |
| Live updates      | Pusher Channels                                     |
| Images            | Cloudinary and next-cloudinary                      |
| Checks            | Vitest, ESLint 9, TypeScript                        |

## Local setup

### 1. Install dependencies

Use Node.js **24.x** and npm. From your checkout:

```bash
cd bidlane
npm ci
```

### 2. Configure services and environment variables

You need a MongoDB deployment configured as a replica set (for example, MongoDB Atlas), a Pusher Channels app, and a Cloudinary account. Bidding uses database transactions, so a standalone MongoDB server is insufficient.

Create `.env` in the repository root. This makes the configuration available to both Next.js and the Prisma CLI. The file is gitignored; use your own values and keep secrets out of version control.

```dotenv
# MongoDB — include the database name
DATABASE_URL="mongodb+srv://USER:PASSWORD@CLUSTER.mongodb.net/bidlane"

# Authentication
NEXTAUTH_URL="http://localhost:3000"
NEXTAUTH_SECRET="replace-with-a-random-secret"

# Optional: the public origin for canonical links, link previews, robots.txt and
# the sitemap. Defaults to NEXTAUTH_URL.
# NEXT_PUBLIC_SITE_URL="https://www.bidlane.net"

# Cloudinary — names match server/uploads/cloudinary.ts
NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME="your-cloud-name"
NEXT_PUBLIC_CLOUDINARY_API_KEY="your-api-key"
CLOUDINARY_API_SECRET="your-api-secret"

# Pusher Channels — the app currently uses the us2 cluster
PUSHER_APP_ID="your-app-id"
NEXT_PUBLIC_PUSHER_APP_KEY="your-app-key"
PUSHER_SECRET="your-app-secret"

# Authenticates scheduled auction starts, finalization, reminders and email delivery
CRON_SECRET="replace-with-another-random-secret"

# Resend: required for the contact form; optional for notification emails
RESEND_API_KEY="re_your-api-key"
EMAIL_FROM="BidLane <alerts@your-verified-domain.com>"

# GitHub OAuth
GITHUB_ID="your-github-client-id"
GITHUB_SECRET="your-github-client-secret"

# Google OAuth
GOOGLE_CLIENT_ID="your-google-client-id"
GOOGLE_CLIENT_SECRET="your-google-client-secret"
```

Generate independent values for `NEXTAUTH_SECRET` and `CRON_SECRET`, for example with `openssl rand -base64 32`.

Service configuration:

- **MongoDB:** Allow the development machine to connect and create a database user with access to the configured database.
- **Pusher:** Create the app in `us2`. To use another cluster, update both [server/realtime/pusher-browser-transport.ts](server/realtime/pusher-browser-transport.ts) and [server/realtime/pusher-server-transport.ts](server/realtime/pusher-server-transport.ts).
- **Cloudinary:** Configure the cloud name, API key, and server API secret. New uploads use signed server requests and need no unsigned preset. For an existing deployment using `auctions`, follow the [coordinated cutover guide](docs/upload-cutover.md) after deploying the secured uploader.
- **OAuth:** Configure callback URLs as `http://localhost:3000/api/auth/callback/github` and `http://localhost:3000/api/auth/callback/google`. Credentials sign-in does not require OAuth keys, but both social providers are registered and their buttons require valid provider credentials.
- **OAuth account linking:** GitHub and Google do not merge an unlinked provider identity into an existing account just because the emails match. Use the original sign-in method; password users can use password recovery. The adapter also blocks new OAuth connections to password accounts even when a valid password session is present, preventing an unverified signup from planting a provider login that survives recovery. New OAuth signups and already-linked provider subjects continue to work. GitHub still checks its authenticated email API for a verified address using the `user:email` scope (or read access to email addresses for GitHub Apps); sign-in fails if verification cannot be confirmed. Registering with email/password after OAuth signup still rejects an existing email; it does not add a password. Existing provider connections are preserved: this preventive change does not determine whether historical mixed password/OAuth accounts were linked legitimately. Confirmed affected accounts need a separate review of their provider connections and session revocation.
- **GitHub account persistence:** Keep `Account.refresh_token_expires_in` in the v8 contract and native account allowlist. NextAuth v4 forwards GitHub's token response to the adapter. Regenerate the contract/types and redeploy after schema changes (`npm run build` includes emission). MongoDB accepts the optional field without backfilling existing accounts.

### 3. Generate and review database adoption

```bash
npm run db:generate
npm run db:validate
npm run db:native:indexes
npm run db:audit
npm run db:plan
```

Application queries and builds use Prisma 8. Generation/validation are offline;
`db:audit` reads document counts, BSON types and field names without reporting
values. `db:plan` previews DDL without applying it. For a fresh database,
`npm run db:native:indexes -- apply` initializes the additive index inventory
before audit/plan.

Back up the target and rehearse on a disposable copy before adoption. Once
migrated writers are deployed and old writers are stopped, resolve audit issues
and review the plan, then run `npm run db:push`. This command now uses the v8
**guarded adoption flow**: it refuses incompatible documents and unreviewed
schema operations before applying validators and verifying the database. It
never backfills, deletes, or converts application data. Raw CLI database commands bypass these guards. See the [migration guide](docs/prisma-8-migration.md#database-management-rehearsal).

If the audit finds missing legacy User arrays or `endingSoonEmailsEnabled`,
`npm run db:backfill-users` previews the narrowly scoped repair without writes.
Review it and follow the [backfill procedure](docs/prisma-8-migration.md#missing-user-defaults)
before explicitly applying it; database adoption never runs this repair automatically.

`npm run db:rehearse-copy` backs up the configured database and rehearses repair
and adoption on a fresh local copy. It requires MongoDB Database Tools and an
explicit loopback test URL; see the [restored-copy procedure](docs/prisma-8-migration.md#restored-copy-rehearsal).

`db:plan` also reports missing management privileges for the planned DDL.
Validator additions require `collMod`; see the [development adoption status](docs/prisma-8-migration.md#development-adoption-status)
for the historical adoption results.

**Production runs Prisma 8 and database adoption is complete.** On 2026-11-14,
the operator confirmed that development and production use the same database
connection. Read-only checks against that database passed the data audit and
native index inventory, and the schema plan reported zero pending operations.
See the [production adoption status](docs/prisma-8-production-cutover.md#production-adoption-status)
for verification details and the archived cutover procedure. Vercel builds emit
the contract and build the app; database adoption is a separate operation.

`npm run services:check` checks provider credentials and the local cron inventory
without sending mail, publishing events, uploading files, or modifying data.
Actual OAuth, delivery, and deployed scheduler checks remain separate.

Prisma 8 is the sole CLI and runtime contract toolchain. `prisma.config.ts`
keeps default contract emission offline; guarded management uses the separate
`prisma.management.config.ts`. Tests use independent stored-field requirements,
BSON fixtures, and application expectations without a generated Prisma 6 client.
The legacy Studio command has been retired; `db:audit` and `db:plan` provide
read-only compatibility and schema inspection.

### 4. Start the app

```bash
npm run dev
```

Open [localhost:3000](http://localhost:3000). To try bidding, use a second account: sellers cannot bid on their own listings.

Auction views use `q` for search, `status=live|upcoming|ended` for the home page tabs, and `sort=newest|ending-soon|bid-low|bid-high|mileage-low`. For example, `/?status=live&q=Porsche&sort=bid-high#auctions` opens matching live auctions with the highest bids first. The old `/live/listings`, `/future/listings`, and `/past/listings` URLs permanently redirect to their matching homepage tabs, preserving search and sorting. Missing or unsupported values open the Live tab with newest listings. Status and sort changes create browser history entries; typing search updates the current entry. Unknown bid amounts appear last in both bid sort directions, and ending soon puts live auctions with scheduled end times first.

## Development commands

| Command               | Purpose                                                     |
| --------------------- | ----------------------------------------------------------- |
| `npm run dev`         | Start the development server                                |
| `npm run build`       | Create a production build                                   |
| `npm start`           | Serve the production build                                  |
| `npm test`            | Run Vitest once                                             |
| `npm run test:watch`  | Run Vitest in watch mode                                    |
| `npm run lint`        | Run ESLint                                                  |
| `npm run lint:fix`    | Apply automatic lint fixes                                  |
| `npx tsc --noEmit`    | Check TypeScript types                                      |
| `npm run db:generate` | Emit the v8 contract and types offline           |
| `npm run db:push`  | Audit, apply additive v8 adoption DDL, sign and verify |
| `npm run db:validate` | Validate v8 source/artifact consistency offline                          |
| `npm run db:v8:emit` | Emit the Prisma 8 contract offline                           |
| `npm run db:audit` | Read-only data compatibility and index audit                 |
| `npm run db:plan` | Audit and preview additive adoption operations without writes |
| `npm run db:rehearse` | Run the guarded local-only management rehearsal              |
| `npm run db:backfill-users` | Preview missing User defaults; `-- --apply` writes them explicitly |
| `npm run db:rehearse-copy` | Back up the configured database and migrate an isolated local copy |
| `npm run db:v8:check` | Read MongoDB version and transaction-support metadata        |
| `npm run db:native:indexes` | Verify the string-ID collections’ existing indexes     |
| `npm run services:check` | Read-only provider authentication and local cron inventory |

Tests live alongside the implementation as `*.test.ts` or `*.test.tsx` files. API and data tests run in Vitest's Node environment; React hook and component tests opt into jsdom. Coverage includes auction transitions, bid validation, finalization, API authorization, data helpers, and live auction state reconciliation after refreshes and missed events.

Run `npm run lint` separately from `npm run build`; the Next.js production build does not run ESLint.

The Chromium smoke test covers seller submission, admin approval, bidding,
finalization, and the buyer and seller handoff. It uses an empty local MongoDB
replica-set database and clears the test database when it finishes. With a
replica set named `bidlane-ci` at `127.0.0.1:28019`, run:

```bash
npx playwright install chromium
NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME=ci-cloud NEXT_PUBLIC_PUSHER_APP_KEY=ci-pusher-key \
  PUSHER_APP_ID=1 PUSHER_SECRET=ci-pusher-secret npm run build
E2E_MONGODB_URL='mongodb://127.0.0.1:28019/bidlane_test_e2e_local?replicaSet=bidlane-ci&directConnection=true' \
  npm run test:e2e
```

The suite starts the production build on port 3100, uses a fixture for the
photo upload, and blocks external service calls. Failure traces appear in
`artifacts/playwright` and are available from failed GitHub Actions runs for
seven days.

## Continuous integration

[GitHub Actions](.github/workflows/ci.yml) runs on pull requests, pushes to
`main`, and manual dispatch. The **Checks** job uses Node.js 24 and `npm ci`,
validates the committed Prisma contract, runs ESLint and unit/component tests,
starts a disposable MongoDB 8.0.38 replica set for native integration tests,
runs the database-adoption/defaults rehearsals separately with one worker,
builds the production app, checks TypeScript including generated route types,
and runs the Chromium auction smoke test.

CI uses only runner-local test databases and placeholder build credentials.
No GitHub secrets or access to the shared development/production database are
required. Contract validation runs before generation so stale committed
artifacts fail the check. MongoDB is removed when the job finishes.

Vercel deployment remains separate. The GitHub ruleset for `main` requires
pull requests to be up to date and pass **Checks** before merging.

Before changing Next.js code, follow [AGENTS.md](AGENTS.md) and read the relevant guides in `node_modules/next/dist/docs/` for the installed version.

## Administrator access

Admins use ordinary BidLane accounts with the `ADMIN` role. Public registration
and profile updates cannot assign roles. New accounts default to `USER`; existing
MongoDB users with a missing or null role are treated as regular users.
Administration includes an overview and listing review tools.

The trusted role command uses the native MongoDB driver. The optional role
field requires no backfill or new database indexes.

1. Register normally or sign in with Google/GitHub to create the intended account.
2. From a trusted checkout with access to the
   intended database, run:

   ```bash
   npm run admin:grant -- your@email.com
   ```

3. Visit `/admin`, or use **Account → Administration**. Refresh the account page
   after granting access to see its new navigation link.

To remove access:

```bash
npm run admin:revoke -- your@email.com
```

These commands load the root `.env` when present; already-set environment
variables take precedence. Check that `DATABASE_URL` points to the intended
database before running them. Email matching is exact, including case, just as
it is for sign-in. The commands update only an existing account's role and are
safe to repeat. They cannot create accounts or alter passwords. Admins can revoke
their own access; a trusted operator can restore it with the grant command.

`/admin` shows account, listing, and live auction counts. Its data endpoint,
`GET /api/admin/overview`, returns `401` for signed-out requests and `403` for
regular users. The page sends signed-out users to sign-in and returns a not-found
page for regular users. Both paths authorize against the current database role;
revocation applies on the next server request without signing out (an already
open overview remains visible until refreshed).

When adding admin tools, call `checkAdmin()` from `server/auth/admin.ts` at each
server data or mutation entry point, and stop on its refusal, before accessing
privileged data. API routes use the route adapter's `admin` policy. Do not
rely on navigation visibility, a layout, the proxy, or a role supplied by the
browser/JWT. The admin page calls `getAdminOverview()`, which checks access itself; the
API route calls `readAdminOverview()` behind the `admin` policy.

## Seller analytics

Open **Account → Seller Analytics** (`/account/analytics`) to compare your
submitted listings. Select a metric to rank vehicles, filter by auction group,
or refresh to get the latest counts. Drafts and other sellers’ listings stay
out of the report. The server returns counts without participant identities.

Views match the listing counter, which starts at one and increments once
per signed-in account. Watchers reflect current watchlists. Bids count
accepted bids, bidders count distinct accounts per auction, and comments
include seller replies.

Engagement measures the share of recorded signed-in viewers who currently
watch, have bid or have commented. It excludes the seller. Each viewer counts
once per listing, even across multiple actions. Watching from an inventory
card alone adds a watcher without adding a viewer. The overall rate divides
total engaged viewers by total viewers across the selected listings.
A dash means no eligible viewers yet.

For existing installations, run `npm run db:native:indexes -- apply` to add
the seller, bid and comment indexes before the usual [database adoption
checks](docs/prisma-8-migration.md#database-management-rehearsal). Existing
records need no backfill.

## Marketplace analytics

Open **Administration → Marketplace analytics** (`/admin/analytics`) to see
marketplace-wide rates for the last 30 days, the last 90 days or all time. The
page authorizes through `checkAdmin()` before reading. Only aggregate statistics
reach the page. Account identities, listing IDs and report content stay private.

Auction rates cover finalized auctions that ended in the period, including
those that received no bids. Sell-through is the share that sold. Bidder
participation is the share that received at least one accepted bid. The unique
bidder count includes each account once across the period. The per-auction
average counts an account once in every auction it bid on.

Handoffs use the same auction end dates. Each sold auction with a recorded
buyer other than the seller contributes one handoff. Later changes update the
original period. Rates and shares with an empty denominator are unavailable.

- **Handoff completion rate** counts handoffs with all six confirmations in
  place. A withdrawal reopens the checklist. A failure overrides completion.
- **Median time to completion** measures from finalization to the last of the
  six current confirmations. The page shows how many completed handoffs have
  a measurable duration. Older sales without a recorded finalization time
  still count toward the completion rate. If none can be timed, the median
  is unavailable.
- **Stalled handoffs** have gone at least 72 hours since finalization or the
  last checklist change. The count uses the pending or claimed reminder
  deadline and excludes completed or failed handoffs and older records without
  a deadline. Each outstanding step counts the handoff once, so the step
  counts can add up to more than the stalled total.
- **Problem report rate** counts handoffs with any open, in-review or resolved
  report once, even if both participants filed reports.
- **Handoff failure rate** counts declared failures. Category shares use all
  failures in the period as their denominator. Sell-through stays unchanged.

Seller submissions count each draft first saved in the period, including
relisting drafts. A draft counts as abandoned if the seller deleted it or
left it unsubmitted for at least seven days without saving changes. Saving
changes returns an idle draft to in progress. Reopening it or clicking Save
without changes leaves the timer unchanged.

**Where Sellers Stopped** groups abandoned drafts by the last saved step.
Visits that end before the first save and step changes that never finish saving
are invisible to the report. Older deletions appear as Unknown.

Before deploying the Finalization timestamp writer, add the
`ProblemReport_listingId_idx` index with `npm run db:native:indexes -- apply`
and follow the [audited adoption flow](docs/prisma-8-migration.md#database-management-rehearsal)
to widen the Listing validator for optional `finalizedAt`. No backfill is
required. The auction deadline and last edit time cannot reliably reconstruct
when Finalization occurred. Draft counts scan `ListingDraft` by creation date,
so they cost more as that collection grows.

## Listing review and moderation

Open **Administration → Review listings** (`/admin/listings`) to see upcoming
listings awaiting review, approved listings, or listings needing changes. The
queue includes older upcoming listings without review fields and loads 20 at a
time. Each review page shows the seller, reserve, disclosures, records, cover,
and all photos. Admins can approve or request changes; requesting changes
requires a reason of up to 2,000 characters, shown to the seller in Account →
Listings and on their listing page.

Each decision creates one notification for the seller under **Account → Notifications**.
**Start Auction** opens the auction setup form. **View Feedback** opens the
private reviewer note, where **Edit Listing** takes the seller to the correction form.
The note stays out of the inbox and email. The seller can turn off review emails
under **Email Preferences → Listing Reviews** without losing inbox notifications.

The existing notification worker checks the seller, review decision and revision
before every send, including retries. It skips read notifications, disabled emails,
superseded decisions, and auctions that have started. An email already accepted
by the provider can still arrive later. Email links return the seller to the
listing after sign-in.

Unapproved upcoming listings are hidden from the homepage, seller profiles,
watchlists, and other visitors' direct listing/image requests. Comments open
only after approval. Sellers can use **Edit listing & submit for review** to
correct all details, add/remove photos, select a cover, and update records. Each
successful save requeues the listing as `PENDING`, clears its current feedback,
and invalidates approval. Saved review decisions remain in the admin history.
The seller can start bidding only while the latest revision is approved; all
content edits are frozen after bidding opens.

`POST /api/admin/listings/[id]/review` accepts `{ revision, decision, reason }`
with `decision` equal to `APPROVED` or `CHANGES_REQUESTED`. It checks the current
admin role, upcoming auction status, and expected revision. The decision,
`ListingReview` audit entry (reviewer ID/name, decision, reason, revision, and
timestamp), and seller notification with its queued email commit in one
MongoDB transaction. The seller’s unread count updates after commit.
Stale reviews and conflicting
edits return `409`. `PATCH /api/listing/[id]` accepts `{ revision, data,
coverImage }` from the owner to save and resubmit a complete corrected listing,
including its photos, cover, VIN and records. It is the only Correction
endpoint and answers `{ saved, reviewStatus, reviewRevision }`.

Before deploying, follow the [audited adoption flow](docs/prisma-8-migration.md#database-management-rehearsal) against the
intended database to add the `ListingReview` collection/history index and the
listing review queue index. For seller notifications, apply the updated
`Notification.kind` validator (adds `review`) and the optional
`User.reviewEmailsEnabled` field before deploying the app. A missing preference
defaults to enabled. Existing decisions do not generate retroactive notifications.
No listing backfill runs: **existing upcoming listings require review and are
hidden until approved**. Existing live auctions and completed results remain
public and cannot be moderated through this workflow. This feature reviews
submissions; it does not certify ownership or vehicle condition, cancel active
auctions, delete listings, or suspend accounts. An already open listing shows updated feedback on refresh.

## Auction lifecycle

New listings require transmission, drivetrain, title status, service history, modifications, and known flaws alongside the existing listing fields, plus 1–20 uploaded photos. Specifications use the choices in `domain/listing/vehicle-details.ts`, including an explicit `Unknown` option. Each disclosure is trimmed and limited to 4,000 characters; sellers must describe unknown history or state “None known” where appropriate. The preview and public listing show these disclosures, and the vehicle summary includes the three specifications. These are seller-reported details, not independent verification.

The six new `Listing` fields are nullable so existing MongoDB documents remain readable and display **Not provided** for missing information. Regenerate the contract/types with `npm run db:generate` when updating an existing checkout. This change adds no indexes and requires no data backfill; deploying the updated application enables reads and writes of the optional MongoDB fields.

1. A submitted listing starts as `UPCOMING` with review status `PENDING`, visible only to its seller and admins.
2. An admin approves the listing or requests changes with feedback. After approval, the listing is public. The seller sets the starting bid, bid increment and end time, then chooses to open immediately or schedule a future start. The listing becomes `LIVE` when bidding opens.
3. Accepted bids update the current price and highest bidder. A bid in the final two minutes sets the end time to **two minutes after that bid**.
4. Finalization changes an expired live auction to `ENDED`. The result is `SOLD` when a bid exists and meets any reserve; otherwise it is `RESERVE_NOT_MET`.

### Scheduled starts

A schedule keeps an approved listing Upcoming. Start and end times are local to the seller when entered, stored as instants and shown in the viewer’s time zone. The server requires a future start before the end. Sellers can start early, reschedule or cancel before the start time. Cancellation keeps Approval. Saving a Correction or requesting changes removes the schedule. Every replacement gets a new `scheduleId`, so a stale action cannot change its successor. Legacy dates alone never open bidding.

`GET /api/cron/start-auctions` runs every minute with the same bearer secret as Finalization. Each run handles up to 100 openings and reminder claims in start-time order within a 40-second work budget. Watchers get a reminder during the hour before a scheduled start and a notification when bidding opens. A visible countdown also asks the server to open bidding at zero. An eligible first bid can open bidding in the same transaction if it arrives ahead of both requests. All three paths recheck the stored terms, server time and Approval. A late worker preserves the advertised deadline. If the entire window has passed, the seller is notified to choose new times and the listing stays Upcoming.

**Before deploying these writers**, follow the [guarded rollout](docs/prisma-8-migration.md#database-management-rehearsal). Back up and rehearse, check `npm run db:plan`, then apply the Listing, User and Notification validators with `npm run db:push` and confirm an empty follow-up plan. Verify the deployed start job alongside the other workers.

Public auction events use listing-specific channels (`listing-<id>`). Personal `watching-update` events use the authenticated account's `private-user-<id>` channel, shared with notifications; the authorization endpoint denies other users' channels. Public `watcher-count-update` events contain only a listing ID and aggregate count. Auction finalization runs through a scheduled endpoint, and active listing pages also request finalization when their countdown reaches zero.

Public listing data uses an explicit runtime field allowlist across the homepage, auction detail provider, sidebar cards, account watchlists, and serialized watch events. Browsers receive `isNoReserve`, `isReserveMet`, `watcherCount`, and the current viewer's `isWatching` state instead of reserve amounts or watcher/viewer identity arrays. Public bid author and seller IDs remain available for bid history, leadership, and seller profiles. Seller editing data adds only authorized reserve and review fields; notification/finalization workers retain their private server-side records. New database fields are excluded from public payloads until explicitly allowed. Listing submission and published-draft replays return only the listing ID, preventing later replays from exposing accumulated activity. Deploy server and client changes together so old clients do not keep subscribing to the retired public watch-activity channels; a page reload loads the new subscriptions.

The **How it works** page (`/faq`) explains the two-minute extension, bid minimums, reserves, auction results, and the handoff. Direct links are `/faq#auction-rules`, `/faq#after-auction`, and `/faq#fees`. Bidding views link to these explanations, and a sold listing links its winning buyer and seller to their purchase or sale details. BidLane currently charges no platform fees: no listing fees, buyer’s premiums, or seller commissions. Vehicle payment and costs such as inspection, transport, insurance, taxes, and registration are arranged separately. The current app records auction outcomes and contact information; it does not process or confirm vehicle payment or track delivery.

[vercel.json](vercel.json) declares a once-per-minute request to `/api/cron/finalize-auctions`. The endpoint requires an `Authorization: Bearer <CRON_SECRET>` header and processes up to 100 expired auctions per request. Its response reports `checked`, `finalized`, `skipped`, `failed`, and `hasMore`.

## Project layout

Code is split into four layers. Lint enforces the import directions; see [ADR 0001](docs/adr/0001-four-code-layers.md).

| Layer  | Folder                | Holds                                                        | May import                         |
| ------ | --------------------- | ------------------------------------------------------------ | ---------------------------------- |
| domain | `domain/`             | Pure, client-safe rules, schemas and types                   | Only types from the Prisma contract |
| data   | `prisma/`             | Prisma contract, client and repositories                     | domain                             |
| server | `server/`             | Server-only I/O: commands, queries, auth, email, uploads     | domain, data                       |
| app    | `app/`, `proxy.ts`    | Routes, pages, components, hooks, context                    | domain, server                     |

```text
app/
├── (site)/          # Home page, auction browser, authentication components
├── account/         # Listings, bids and wins, profile, notifications, purchases and sales
├── admin/           # Listing review and moderation
├── api/             # Route handlers and colocated tests
├── components/      # Shared interface components
├── context/         # Authentication, auction state, notification, and toast providers
├── hooks/           # Countdown, listing, watchlist, and Pusher hooks
├── listing/[id]/    # Auction detail page and interactions
├── submit-listing/  # Vehicle submission
└── test/            # Test fixtures
domain/
├── auction/         # Auction lifecycle, phase, display, guidance and inventory
├── email/           # Email outbox lease contract; recovery email eligibility and content
├── listing/         # Listing codec, capabilities, Review rules, vehicle details and facts, completion
├── notifications/   # Notification shapes, email policies and message content
├── schemas/         # Validation schemas and the CSP-safe zod entry point
├── types/           # Shared domain types and stored row types
├── uploads/         # Upload policy
└── utils/           # Formatting, serialization and email normalization
server/
├── auction/         # Auction commands, Finalization, ending-soon reminders
├── auth/            # Auth config, sessions, email verification, password reset
├── email/           # Email port, Resend adapter, in-memory fake and the Email outbox
├── engagement/      # Comments and watchlist commands
├── listing/         # Submission, Review, Correction, seller profile
├── notifications/   # In-app notifications; the Notification and recovery email kinds of the Email outbox
├── platform/        # Database client, repository entry points, logging, API helpers
├── queries/         # Page and route reads: auctions, bids, comments, current user, account data
├── quotas/          # Quota admission; abuse, contact, password reset and upload quotas
├── realtime/        # Pusher event catalog and transports
└── uploads/         # Cloudinary image uploads
prisma/
├── native/          # Write repositories and transactions
├── reads/           # Read repositories
├── listing-visibility.ts # Public-Listing query filter
└── v8/contract.ts   # Canonical typed database contract
prisma.config.ts     # Offline Prisma 8 contract emission
proxy.ts             # Authentication for account, submission, and user routes
public/              # Static assets
vercel.json          # Auction and email schedules
vitest.config.ts     # Test configuration
```

## Key API routes

| Route                           | Method    | Purpose                                                    |
| ------------------------------- | --------- | ---------------------------------------------------------- |
| `/api/auth/[...nextauth]`       | GET, POST | NextAuth authentication                                    |
| `/api/register`                 | POST      | Register a credentials account                             |
| `/api/account/profile`          | PATCH     | Update the current user's profile                          |
| `/api/new-listing`              | POST      | Create a vehicle listing                                   |
| `/api/auction-start`            | POST      | Start now, schedule or replace an approved auction start  |
| `/api/auction-start`            | DELETE    | Cancel the seller's current schedule                       |
| `/api/auction-open`             | POST      | Ask the server to open a due auction                       |
| `/api/cron/completion-reminders` | GET       | Remind participants with outstanding handoff steps        |
| `/api/cron/start-auctions`      | GET       | Open due auctions and queue reminders for watchers         |
| `/api/place-bid`                | POST      | Place a bid on a live auction (requires `Idempotency-Key`) |
| `/api/auction-finalize`         | POST      | Finalize an expired auction (client expiry, seller retry)  |
| `/api/cron/finalize-auctions`   | GET       | Finalize expired auctions in a batch                       |
| `/api/comments`                 | POST      | Add a listing comment (requires `Idempotency-Key`)         |
| `/api/update-watchlist`         | POST      | Update the current user's watchlist                        |
| `/api/listing-view`             | POST      | Record a listing view                                      |
| `/api/uploads`                  | GET, POST | Check upload policy or upload one authorized file         |
| `/api/cloudinary-images`        | GET       | Read saved listing images                                  |
| `/api/listing/[id]`             | PATCH     | Correct a listing and return it to review                  |
| `/api/listing/[id]/relist`      | POST      | Create or reopen an eligible seller’s Relisting Draft |
| `/api/listing/[id]/reports` | POST | Submit a private problem report for a Sold Auction |
| `/api/admin/reports` | PATCH | Start review, add an internal note, resolve a problem report, or resolve it and declare a Failed handoff |
| `/api/listing/[id]/completion` | GET, PATCH | Read shared progress or confirm a transaction step as the current participant |

Image uploads use the authenticated `/api/uploads` endpoint with a server-enforced 4 MB cap, format restrictions, shared quotas, and ownership checks. New listings include the uploaded photo URLs in `/api/new-listing`; changing photos on an existing listing is a Correction, saved through `PATCH /api/listing/[id]`. The gallery renders saved images supplied by the listing page without a second image-list request.

Application-owned API failures return JSON with an `error` string and an appropriate HTTP status. Malformed JSON, non-object bodies, and invalid fields return `400`; unexpected failures return `500` with a public message while the error is logged on the server. Routes whose errors can carry personal data or secrets are the exception: they log only the error's type (see [ADR 0001](docs/adr/0001-four-code-layers.md)). They are `POST /api/listing/[id]/reports`, `PATCH /api/admin/reports`, `POST /api/account/verify-email`, `POST /api/verify-email`, `POST /api/forgot-password`, `POST /api/reset-password`, `POST /api/contact`, `GET /api/cron/send-notification-emails` and `GET /api/cron/send-recovery-emails`. Partial cron failures retain the batch summary and add an `error` string. NextAuth's authentication endpoints use their own protocol.

### Post-auction completion

Account → **Purchases & sales** includes a shared payment, paperwork, and pickup checklist for each sold auction with a recorded buyer. Buyers and sellers can also open it from their win, sold listing, or the auction detail page. Each participant confirms their own side of each step; both confirmations are needed to complete a step, and all three steps must be complete for the transaction to show **Transaction complete**. Unchecking your own confirmation reopens that step. Confirmations are saved on the listing with timestamps and refresh every 20 seconds while the page is visible, and when returning to it. The checklist records the parties' agreement; it does not process payments, transfer documents, or book transport.

A **Failed handoff** permanently freezes the checklist, even when all six confirmations are present. Both participants can review the saved confirmations and file private problem reports. Completion reminders stop, including queued reminder emails. The public Result remains Sold.

Only the winning buyer and seller can read or change progress. Neither can change the other's confirmation. Checklist dates and reminder timing stay private. Each new confirmation sends the other participant an in-app notification linking to that transaction. Retrying a confirmation or removing one sends nothing. Confirming again after reopening a step counts as new progress.

After 72 hours without a change, each participant with outstanding confirmations gets one in-app reminder listing their remaining steps. The timer starts at Finalization of a Sold auction with a distinct buyer and restarts when either party changes the checklist. Completing all steps cancels the reminder. Older sales enter the schedule on their next checklist change, so no backfill is needed. Both notifications also support optional email.

Turn on **Account → Notifications → Email Preferences → Completion Reminders** to get an email when the other party confirms a step or your handoff stalls. New and existing accounts default to off. These emails link through sign-in to the shared checklist. The notification worker checks the preference, unread status, and the recipient’s current role on every attempt. It skips a withdrawn or replaced confirmation and cancels a stall reminder when the checklist changes. Switching off handoff emails leaves in-app notifications available.

`GET /api/cron/completion-reminders` requires `Authorization: Bearer <CRON_SECRET>`. Vercel calls it every 15 minutes. Each run processes up to 100 handoffs in due order within 40 seconds. The response counts handoffs in `checked`, `queued`, `skipped`, and `failed`, with `hasMore` indicating a full batch or time limit. The job claims each reminder and saves its notifications in one transaction. Failed claims remain eligible for retry.

**Before deployment**, run `npm run db:native:indexes -- apply` to add the due-date index. Follow the [audited adoption flow](docs/prisma-8-migration.md#database-management-rehearsal) to apply the optional `Listing.completionReminderDueAt` and `Listing.completionReminderClaimedFor` dates, the optional `User.completionEmailsEnabled` flag and the `completion` Notification kind, then deploy the generated contract and application together.

Focused checks include `npm test -- app/api/listing/'[id]'/completion app/account/components/CompletionChecklist.test.tsx domain/notifications/completion-notifications.test.ts`. With a guarded local MongoDB replica set in `NATIVE_TEST_DATABASE_URL`, run `npm test -- prisma/native/completion.integration.test.ts prisma/native/auctions.integration.test.ts` to exercise retries, concurrent claims, and rollback.

### Problem reports

The winning buyer and seller can each choose **Report a Problem** below the checklist in **Account → Purchases & Sales**. Each can have one active report per sale. The reporter can check its status there and read the resolution. The other party cannot see the report or resolution. Reports do not change the auction Result or checklist.

**Administration → Problem reports** (`/admin/reports`) shows active reports oldest first and resolved reports newest first. Administrators involved in the sale are excluded. Start a review, add private notes, or resolve with a message to the reporter. The first note also starts review. Each action records its administrator and time. Resolution is final for that report. The reporter can file another problem afterward.

Resolving a report saves one in-app notification for the reporter in the same transaction. **View Resolution** opens that report in **Purchases & Sales**, even after the reporter files another one. The notification identifies the vehicle and keeps report details, internal notes and the resolution text out of the inbox. Only the reporter’s unread badge receives a real-time update. Submissions, reviews and notes produce no notifications. Problem reports never trigger email.

**Before deploying notifications**, follow the [audited adoption flow](docs/prisma-8-migration.md#database-management-rehearsal) to add `report` to the `Notification.kind` validator. Deploy the generated contract and application together. Previously resolved reports need no backfill.

**Rollout.** Run `npm run db:native:indexes -- apply` and verify with `npm run db:native:indexes` before deploying. The native `ProblemReport` collection has four secondary indexes for reporter history, the two admin queues and the handoff analytics lookup. It needs no Listing changes or backfill. Each report's string ID combines the Listing ID, reporter ID and consecutive report number. The previous report must be resolved before the next number can be used. A repeated submission with the same number and content returns the existing report. Different content for that number returns 409. Admin actions require the current history length as their revision, so a stale action cannot append a duplicate note or overwrite a resolution.

### Failed handoffs

When a sale falls through, an administrator outside the sale can choose **Resolve and Declare Failed Handoff** on an active report instead of **Resolve Report**. They write a message to the reporter, choose one of six Failure categories and add a required private explanation. A separate confirmation names the vehicle and its permanent consequences, and **Cancel** changes nothing. Review, notes, ordinary Resolution and filing a report never declare failure.

One transaction closes that report, records the decision with the administrator and time, marks the Handoff failed, cancels Completion reminders and saves the Notifications. Both participants get an in-app Handoff failure notification. Only the reporter also gets the Resolution. The checklist stays readable but rejects every later change, including from stale pages. The Auction stays Sold in public, other active reports stay open for ordinary Resolution, and the seller can relist the vehicle. Only administrators outside the sale see the category and explanation, in the resolved queue and as aggregates in Marketplace analytics. Concurrent declarations through different reports let only one win, and retries never repeat its effects.

See the [rollout and recovery guide](docs/failed-handoff.md) for the validator change, deployment order, smoke checks and how to stop new declarations without losing recorded ones.

### Bid request retries

`POST /api/place-bid` requires an `Idempotency-Key` header containing 16–128 ASCII letters, digits, underscores, or hyphens. Generate a fresh UUID for each confirmed bid; reuse that key with the same listing and amount when retrying an uncertain request. Keys are scoped to the authenticated user. Reusing an accepted key with a different listing or amount returns `409`.

`POST /api/comments` requires an `Idempotency-Key` header of the same shape, scoped to the author. Retrying with the same key, listing, body and image returns the comment already posted (`201`) without notifying anyone again; the same key with different content returns `409`.

Before deploying comment keys, run `npm run db:native:indexes -- apply` against the target to create the partial unique `Comment_userId_key_key` index, then follow the [audited adoption flow](docs/prisma-8-migration.md#database-management-rehearsal) and run `npm run db:push` to apply the Comment validator for the optional `key` field. Deploy the emitted contract and application together. Existing comments need no backfill.

The bid, auction updates, notifications, and `BidSubmission` response snapshot commit in one transaction. Successful retries return the original `201` response, including its original auction deadline, even after the auction changes or ends; they create no new bids, notifications, or extensions. A replay confirms historical acceptance, not that the bidder still leads. Rejected requests do not reserve a key. Transaction contention is retried up to three times, then returns `503`; retry with the same key.

The bid form preserves its request key and exact amount while retrying network failures or server errors, and allows that retry after auction end. This pending state lasts while the form remains mounted; reloading or leaving the page clears it. Successful request records have no automatic expiration.

Before deploying, follow the [audited adoption flow](docs/prisma-8-migration.md#database-management-rehearsal) to create the `BidSubmission` collection and its unique `(userId, key)` index, then deploy the updated contract and application together. Existing bids need no backfill. MongoDB must support transactions (a replica set).

## Saved listing drafts and photo guidance

Vehicle submissions autosave after 1.5 seconds of inactivity to a separate, owner-only `ListingDraft` collection. Incomplete or temporarily invalid fields are preserved without publishing anything. **Save draft** saves immediately; **Save & exit** waits for a save before returning to Account → Listings. Wait for **Draft saved** before navigating away. Refreshing a saved `/submit-listing?draft=<id>` link restores details, current step, photo order/cover, vehicle records (including unfinished labels), and the private photo checklist. Reloading or closing a tab with unsaved changes triggers the browser’s standard warning; in-app navigation and browser shutdown cannot guarantee a final write. Drafts are saved to the account, not browser local storage.

Account → Listings shows saved drafts with resume and delete actions. Every draft read/write/delete and server-side resume lookup checks the signed-in owner. Drafts do not enter public auction browsing, seller profiles, search, or live bidding. Cloudinary upload URLs are still publicly accessible if someone has the URL: private draft metadata is not private media hosting. Removing a photo, record, or draft removes saved references, not Cloudinary assets. Deleting a draft clears the saved content and keeps an internal marker so an uncertain create retry cannot resurrect it. The marker retains the last saved step number for [marketplace analytics](#marketplace-analytics).

Saves serialize in the browser and use version checks on the server. A stale tab receives `409` and keeps its unsaved inputs visible instead of overwriting another device’s work. Lost responses retry with the same draft ID/save key; the client resolves an uncertain earlier save before applying newer edits. Submission uses `POST /api/new-listing` with `{ draftId, revision }`. The server rejects direct `{ data }` requests. It checks ownership and revision, returns the original Listing ID for a matching retry, then checks eligibility for a new Submission. The same transaction checks [seller registration](#seller-registration), validates the saved snapshot, creates one Upcoming Listing in Awaiting review and links the Draft to it. Submitted Drafts disappear from the Draft list and old resume links redirect to the Listing.

Draft endpoints are `POST /api/listing-drafts` and `GET`, `PATCH`, `DELETE /api/listing-drafts/[id]`. Creation accepts a client-generated ObjectId, UUID save key, and bounded payload. Updates include the saved revision; deletion requires `{ revision }`. Photo URLs and record URLs remain validated even in incomplete drafts. Draft fields allow up to 100 characters for make/model, 200 for location, 10,000 for description, and the existing 4,000 per disclosure.

The photo step provides an optional private checklist for exterior, interior, engine bay, underside, wheels/tires, and known damage/flaws, plus safe capture guidance. It is a seller planning tool, not automatic photo or condition verification. The existing **20-photo** limit applies to drafts, listing creation, and later gallery uploads. Sellers can choose the cover, move photos earlier, or remove them; order and cover persist through resume and publication.

Before deploying, follow the [audited adoption flow](docs/prisma-8-migration.md#database-management-rehearsal) against the target database to create `ListingDraft` and its owner/status/update index, then deploy the updated contract and app together. MongoDB transactions are required for draft creation/publication. Existing listings need no backfill. Tests mock database and uploads; verify a real save, cross-device resume, and publication after setup.

### Relisting after an Unsold Result or a Failed handoff

The seller can choose **Relist Vehicle** from **Account → Listings → My Vehicles** or the original Listing after an Unsold Result or a Failed handoff. Filing a problem report alone does not grant eligibility. The private Draft starts at Details with the previous Reserve, vehicle details, disclosures, registered photos and records. The cover moves to the front and the photo checklist starts empty. Files must be registered to the seller for the correct purpose and either unbound or bound to the source Listing. The seller can upload missing files again and change or remove the Reserve before Submission.

`POST /api/listing/[id]/relist` takes an empty JSON object. The server reads the source, and a unique partial index on `ListingDraft.relistedFromId` ensures concurrent requests open the same Draft. Deleting the Draft releases the source. Submission keeps the link so the original points to the new Listing, which starts Awaiting review with fresh Auction and engagement data. The original bids, comments, Result and private handoff history stay in place.

Before deployment, add and verify `ListingDraft_relistedFromId_key` using `npm run db:native:indexes -- apply` and `npm run db:native:indexes`. Follow the [audited adoption flow](docs/prisma-8-migration.md#database-management-rehearsal) to widen the ListingDraft validator for the optional source ID. Existing Drafts require no backfill.

## Password recovery

The sign-in form links to `/forgot-password`; `/reset-password` accepts the emailed fragment token and asks for a new password twice. Recovery uses the existing `RESEND_API_KEY`, verified `EMAIL_FROM`, `NEXTAUTH_URL`, `NEXTAUTH_SECRET`, and `CRON_SECRET` values. No separate Resend credentials are required. New reset passwords must contain at least 12 characters and fit bcrypt’s 72-byte limit; existing passwords continue to work until changed.

`POST /api/forgot-password` validates the email and queues the same work for every valid address. It never queries accounts or waits on an email provider in the request path, and returns the same confirmation for eligible, unknown, connected-only, and throttled requests. Database-backed quotas allow three requests per address per fixed 15-minute window and 30 globally per fixed minute. The worker alone checks for an unambiguous, case-insensitive email match with an existing password; OAuth-only users must continue signing in through Google/GitHub. Legacy case-colliding accounts require support rather than guessing which account to reset.

Each request replaces prior links for that address. Tokens expire 30 minutes after the request and work once. The database stores a SHA-256 token hash and a random nonce; a domain-separated HMAC using `NEXTAUTH_SECRET` lets the delivery worker derive the link without persisting a plaintext token. Links use the configured application origin, not request host headers. The reset page captures and removes the URL fragment and never consumes a token on load. Confirmation validates both passwords, atomically claims the unused nonexpired token, updates only the bound password account, rotates its session version, and queues a password-change notice. Neither requesting a link nor receiving mail changes the password or signs anyone out.

`GET /api/cron/send-recovery-emails` requires `Authorization: Bearer <CRON_SECRET>`. The once-per-minute schedule is declared in `vercel.json`; configure an equivalent scheduler on other hosts. Run it frequently enough that reset emails arrive before their 30-minute expiry. The worker leases jobs across instances, retries transient failures up to five delivery attempts, and uses stable Resend idempotency keys for uncertain delivery. Replaced/used/expired links and ineligible accounts are skipped. It processes up to 20 jobs within a 40-second budget per run. Completed mail jobs are retained for 30 days; reset records more than a day past expiry and expired quota buckets are cleaned up during processing. Provider acceptance does not guarantee inbox delivery; check Resend logs for bounces.

Password reset rotates nullable `User.sessionVersion`. Both NextAuth session decoding and the authenticated-page proxy check it against the signed JWT, so existing cookies lose access on their next authenticated request. Legacy sessions without a version remain valid until the account’s first reset. Credentials logins capture the version before password comparison to reject a login racing a reset; client session updates cannot upgrade a revoked token. Fresh Google/GitHub sign-ins still work. The current browser clears its session cache on successful reset, then offers normal sign-in rather than signing in automatically.

Before deploying, follow the [audited adoption flow](docs/prisma-8-migration.md#database-management-rehearsal) against the target database to create `PasswordReset` (including the unique token hash), `PasswordResetQuota`, and `RecoveryEmail` collections/indexes, then deploy the updated application. No user backfill is required. MongoDB transactions and a working recovery-email scheduler are required. Unit tests cover the pure reset rules and email content; delivery is tested end to end against a MongoDB replica set with an in-memory fake email adapter, so no test sends email (see the [migration guide](docs/prisma-8-migration.md) for running them locally). Verify real delivery, reset, and old-session rejection after service setup. The design follows [OWASP’s password recovery guidance](https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html).

### Account email identity

New password and OAuth accounts store trimmed, lowercase email addresses. Signup
rejects existing addresses case-insensitively, including legacy mixed-case
accounts; the existing unique email index prevents concurrent canonical signups.
Password sign-in preserves exact legacy access and otherwise accepts only an
unambiguous case-insensitive match. Existing stored addresses and their sessions
are not rewritten. Historical case-colliding accounts still require support
review and are never automatically merged. See the [email identity guide](docs/email-identity.md)
for compatibility, rollout, and recovery checks.

## Account sanctions

In Administration → Problem reports → Resolved, choose **Restrict Account**. An administrator outside the sale can restrict either participant’s bidding or selling. Review the affected schedules, write private grounds and a separate participant message, and confirm. Administration → Account sanctions shows the decision history and allows early lifting with a reason. Profile shows current restrictions and links to Contact for review.

A selling restriction cancels scheduled starts permanently. Sellers can still save Drafts, make Corrections and settle existing sales. They must choose new times after reinstatement. A bidding restriction leaves accepted bids in place. Each decision and early lift sends one in-app notice. Expiry uses server time without a worker.

### Rollout and Recovery

1. Back up the database and rehearse on a replica set. Run `npm run db:native:indexes -- apply`, verify with `npm run db:native:indexes` and check `npm run db:audit`. The two new native collections use string keys. AccountSanction has indexes for participant status and history. AccountGate uses its default unique key per account and scope and is created on first use. Existing accounts require no backfill. No managed validators change.
2. Block POST to `/api/admin/sanctions` at ingress during rollout. Deploy all writers, including scheduled opening workers, and drain old processes before allowing decisions. Verify bidding, Submission and scheduled openings with test accounts in staging.
3. For recovery, block new decisions first. Keep enforcement running. If reverting to older writers, pause bids, Submission and every opening path including cron and countdown until compatible writers return. Restore decisions, gates, Listings and Notifications together from a consistent backup. Never clear gates or reconstruct cancelled schedules to undo a decision. Use **Lift Restriction**.

## Bidder registration

Choose **Register to Bid** on an Upcoming or Open Listing or in **Account → Profile**. Enter your full legal name, verify your email, add your international mobile number, request an SMS, enter its code and accept the displayed bidding agreement. Resume from Profile after leaving or losing a response. If SMS delivery fails, choose **Refresh Progress** before requesting another text. The originating Listing ID is remembered for this account in the same browser until you follow **Return to Listing**. A phone change requires a fresh check. A new agreement version requires fresh acceptance. Registration is free and covers all Auctions. Vehicle payment stays between the buyer and seller.

The authenticated `POST /api/account/marketplace-registration` handles private details, SMS sends and checks, and agreement acceptance. Signed-in users can save just their name before confirming their email. Every other registration action requires a verified email. Twilio Verify checks phone access. The name is self-reported and no identity or funds check takes place. The registration stays out of public and Handoff data. A registered buyer can bid during an SMS outage. See [abuse controls](docs/abuse-controls.md) for limits.

## Seller registration

Choose **Account → Profile → Register to Sell** before starting a Draft or while preparing one. Enter your private full legal name, verify your email, add your international mobile number, check the destination, then request and enter the SMS code. Existing bidders can go straight to the seller agreement. A seller can later accept the bidding agreement without another text. Resume either registration in Profile.

The editor shows the outstanding steps through preview. **Register to Sell** waits for uploads and saves the current Draft before opening Profile. Resolve a save conflict or retry an interrupted save before leaving. **Return to Draft** reopens the saved step. Review your changes and choose **Submit Listing** explicitly. A selling restriction separately blocks Submission even with registration complete. A bidding restriction leaves selling available.

The seller agreement covers authority to sell, accurate descriptions and disclosures, availability, fair bidding and completion of the sale when the winning bid meets any Reserve. The seller reports their own name, authority and vehicle details. Contact checks cannot establish identity or ownership. Registration alone never submits or approves a Listing, grants bidding rights or lifts an Account sanction.

The authenticated registration endpoint accepts `accept-bidder` for bidding and `accept-seller` for selling. Each request names the version displayed in Profile. The server records the version and acceptance time independently in `bidderAgreementVersion` and `bidderAcceptedAt` for bidding and `sellerAgreementVersion` and `sellerAcceptedAt` for selling. Its progress reports `accepted.bidder` and `accepted.seller`. Repeating acceptance keeps the original time. A stale version returns 409. Refresh Profile and read the updated agreement. Never infer acceptance from an existing Listing or from the other agreement.

### Shared contact details and recovery

**Account → Profile → Private Contact Details** uses the same authenticated endpoint and native `MarketplaceRegistration` record for buyers and sellers. Confirming a phone never accepts an agreement. A name correction can leave the masked number blank to keep it. Changing the normalized number clears verification and the pending code in one write. A single new check covers both roles. The agreements and SMS limits carry over.

For an existing #190 installation, keep the collection, account IDs, quota records, secrets and Verify service in place. No copying or backfill is needed. Rehearse on an isolated backup with simulated SMS. Check that a registered bidder still qualifies, a pending code resumes with a masked destination and an account without a record starts with its verified email only. Compare eligibility and counts without exporting names, numbers or challenge identifiers.

If an update times out, refresh Profile to read the saved state. After a failed resend, try the previous code if still valid. Wait for the cooldown before explicitly requesting another text. For a rollback, keep the records and quotas intact and follow the coordinated writer change below. If progress appears missing, check the database and Verify service configuration before asking users to repeat verification.

## Seller registration rollout

1. **Preview.** Back up the replica set and rehearse the [shared contact checks](#shared-contact-details-and-recovery). Use the existing Twilio Verify service, email setup and quotas. Set `SELLER_REGISTRATION_MODE=preview` on every instance before deploying. Registration is available in Profile and in the Draft editor. Verified email and selling restrictions still apply. Confirm that an existing bidder can accept the seller agreement without another SMS and that registration alone creates no Listing.
2. **Cutover.** Announce the requirement, pause `POST /api/new-listing` at ingress and drain every old Submission writer. Remove the preview override on every instance and deploy them together. **Enforcement is the default.** Leave `BIDDER_REGISTRATION_MODE` unchanged. Include previously saved Drafts and Relisting Drafts in checks before reopening traffic. An email-only account should get a 403 with `code: "registration-required"` pointing to Profile and keep its editable Draft. A registered seller should get a 201 with one Listing in Awaiting review. Repeat the same revision to verify the same ID. Confirm existing Corrections, Approval, Scheduled starts and Handoffs remain available.
3. **Recovery.** After a lost response, use **Retry Submission** with the original Draft revision even if a phone change or restriction now blocks new Submissions. An SMS outage affects new phone checks only. Registered sellers can still submit. If enforcement must be suspended, repeat the pause and drain, restore seller preview across all writers and verify before reopening. Preserve registration records, agreement times, quotas and Draft links. Use the same coordinated cutover for a new seller agreement version. Keep bidder enforcement and its agreement version independent.

## Bidder registration rollout

1. Configure the server-only `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` and `TWILIO_VERIFY_SERVICE_SID` for an SMS-enabled [Verify service](https://www.twilio.com/docs/verify/api/verification). Retain the existing email and quota secrets. Keep provider bodies, numbers and codes out of request logging. Missing SMS configuration prevents new phone checks.
2. Back up the replica set, rehearse adoption on a copy and run `npm run db:audit`. The native `MarketplaceRegistration` collection uses the string account ID as its unique primary key. It is created on first save and needs no secondary index or backfill. Keep existing users’ verified email credit. A missing record means incomplete registration.
3. Deploy with `BIDDER_REGISTRATION_MODE=preview` on every instance to offer registration before requiring it. Announce the cutover and check SMS delivery with a consenting test account. Automated tests simulate Twilio.
4. To enforce, pause new bid requests at ingress, drain old writers, remove the preview override on every instance and deploy them together. **Enforcement is the default.** Verify an email-only account receives a registration refusal, a registered account can bid and a matching accepted retry replays its original response. Reopen bidding. Use the same coordinated change for a rollback to preview or a new agreement version. Keep the private records intact.

## Trust and verification

Account → Profile lets a signed-in user request a verification email using the same `RESEND_API_KEY`, `EMAIL_FROM`, and `NEXTAUTH_URL` as auction emails. `POST /api/account/verify-email` sends only to the authenticated account’s address, with a one-minute resend cooldown stored in MongoDB. The link expires after 30 minutes; requesting another invalidates the previous link. Only SHA-256 token hashes are stored. The `/verify-email` page reads the secret from a URL fragment, clears it from browser history, and requires an explicit confirmation POST so ordinary email link scanners do not consume it. Confirmation claims the single-use token and updates the matching user/email in one database transaction. Failed sends still observe the one-minute cooldown. Existing users are not marked verified automatically. Verified email is required before placing a new bid or submitting a new listing; sign-in, private draft saving, and managing existing listings remain available.

Public seller profiles at `/sellers/[id]` show the public name/photo, membership date, email-verification status, latest current listings, and paginated sold auction results. They do not expose email addresses, password hashes, reserves, or private account activity. An **Email verified** badge means inbox access only. **Sold at auction** describes the auction outcome. Checklist confirmations and problem reports stay private. BidLane currently has no independent inspection or curation workflow, and the homepage no longer claims curated inventory.

Listings support an optional seller-reported VIN/chassis identifier and up to ten labeled public records (PDF, JPG, PNG, WebP). Identifiers normalize to uppercase and accept older/imported chassis numbers; this is basic character/length validation, not VIN decoding, checksum verification, title checks, or proof of ownership. New records upload through BidLane’s authenticated server uploader with a strict 4 MB cap. The server signs Cloudinary requests and registers ownership before a URL can be saved. Existing saved records remain usable. Follow the [coordinated upload cutover guide](docs/upload-cutover.md) to disable the old unsigned preset after deployment. For PDFs, ensure Cloudinary allows PDF delivery in its security settings; see [Cloudinary’s PDF guide](https://cloudinary.com/documentation/ts_how_to_upload_manage_and_deliver_pdf_files). Remove personal details before uploading: files are public. Deleting a record from an unpublished listing removes its reference, not the underlying Cloudinary asset. Contact support for removal of personal information published by mistake.

Sellers can edit VIN and records on upcoming listings in the Listing editor, which saves them with the rest of the Correction through `PATCH /api/listing/[id]`. Owner checks and a status-guarded write prevent edits once bidding opens. Existing listings show **Not provided** / **No records provided** for missing data. Uploaded records and vehicle details are explicitly labeled seller-provided and unauthenticated.

Before deploying, follow the [audited adoption flow](docs/prisma-8-migration.md#database-management-rehearsal) against the target database to create the `EmailVerification` collection and unique token-hash index, then deploy the updated contract and app together. The nullable `Listing.vin` and `Listing.vehicleRecords` fields need no backfill. MongoDB must support transactions. Verify a real email and a PDF/image upload after configuring the services; automated tests mock service delivery.

## Contact form

`/contact` posts to `POST /api/contact` and sends a plain-text email through Resend to the fixed `support@bidlane.net` inbox. It uses the server-only `RESEND_API_KEY` and verified `EMAIL_FROM` sender above, with the visitor’s email as `Reply-To`. The page confirms provider acceptance, preserves fields on failure, and reuses a provider idempotency key on retries to reduce duplicate sends. Acceptance does not guarantee inbox delivery; check Resend delivery/bounce logs if a message is missing. No acknowledgment email is sent to the visitor.

Spam protection includes a hidden honeypot, bounded/validated fields, and atomic MongoDB quotas shared across instances: three attempts per email per fixed 15-minute window and 30 total per fixed minute. A `429` response includes `Retry-After`. Rotating addresses can exhaust the global budget; these are basic abuse controls, not a replacement for a CAPTCHA if targeted spam develops. Expired quota records are removed on subsequent requests; email addresses are hashed in quota keys and message bodies are not stored in MongoDB or application logs.

Before deploying, follow the [audited adoption flow](docs/prisma-8-migration.md#database-management-rehearsal) against the target database to create the `ContactRateLimit` collection/index, then deploy the updated application. Missing mail configuration or database failures return a retryable error with the direct support address. Verify a real submission in the support inbox after configuring Resend.

## Notifications

Listing review decisions, outbid alerts, auction results for sellers and bidders, watched-auction starts, and comments from buyers are saved in MongoDB alongside their originating state changes. Each recipient/event pair has a unique key, so replaying an event preserves its original contents and read timestamp. An outbid alert goes only to the previous leader; increasing your own bid does not create one. A win or sale is recorded only when the reserve is met.

The inbox loads 50 records at a time and stores read timestamps on the server. “Mark all as read” applies through the newest event currently shown, leaving newer arrivals unread. The header and inbox refresh on private Pusher events, reconnect, window focus, and every 30 seconds while the page is visible. Live delivery failures do not discard saved notifications or fail a committed bid or result.

Follow the [audited adoption flow](docs/prisma-8-migration.md#database-management-rehearsal) before deploying this feature; this creates the `Notification` collection and its unique and query indexes. Notifications are recorded for new events after deployment. Previously generated activity cards and browser-local read receipts are not imported.

### Saved searches

Buyers can choose **Save Search** in the homepage inventory, including on empty results. A search uses the same case-insensitive text as the inventory across year, make, model, location and description. **No Reserve** can be saved alone or with text. Other tabs, sorting and pagination are temporary. Under **Account → Notifications**, buyers can remove searches or run them again in **Coming Soon** or **No Reserve**. Each account can save 20 searches of up to 100 characters each.

Approval records one notification per matching buyer and listing. The seller is excluded. Overlapping searches and later approvals preserve the original notification and its read state. Saving a search does not send historical matches. Buyers who opt in before Approval also receive email through the existing worker. Each attempt checks that the notification is unread, the listing is still public and Upcoming or Open, and at least one current search still matches.

Before deploying, [apply the native index and adopt the validators](docs/prisma-8-migration.md#database-management-rehearsal) for the optional user fields and the new notification kind. No backfill or additional scheduled job is needed.

### Notification email delivery

Configure a [Resend](https://resend.com/docs/api-reference/emails/send-email) API key and a sender on a verified domain using `RESEND_API_KEY` and `EMAIL_FROM`. `NEXTAUTH_URL` supplies the public origin for auction and preference links; use HTTPS in production. Never use a `NEXT_PUBLIC_` variable for the API key. Without this configuration the worker returns `503` and leaves the email queue untouched.

Listing reviews, outbid events, auction starts, ending-soon reminders, auction results, handoff progress updates and completion reminders enter the email queue in the same transaction as the in-app notification. A schedule in `vercel.json` calls `/api/cron/send-notification-emails` every minute, independently of auction finalization. It uses the existing `CRON_SECRET` bearer header, processes up to 20 records within a 40-second work budget, and returns `checked`, `sent`, `skipped`, `retried`, `failed`, and `hasMore`. Typical notification latency is up to a scheduler interval plus provider processing. On other hosts, schedule this endpoint alongside the finalization endpoint. Local development requires an explicit authenticated request to exercise the worker.

Saved search, auction start and completion emails are opt-in under **Account → Notifications → Email Preferences**. Other email preferences default to enabled. Watchers who remove a vehicle from their Watchlist stop receiving its start emails. Replaced and cancelled schedules cannot send a pending reminder. The worker checks the relevant preference before every attempt. For outbid emails, the first attempt also skips missing recipients, already-read alerts, closed or expired auctions, and bidders who have regained the lead.

Workers claim records with a two-minute lease. Before contacting Resend, the worker saves an immutable message payload and uses a key such as `outbid/<notification-id>` or `listing-review/<notification-id>` as its [idempotency key](https://resend.com/docs/dashboard/emails/idempotency-keys). Retried requests retain the original recipient and content; a changed recipient address cancels the queued message. Temporary failures retry with exponential delays from one minute to 30 minutes, honoring longer provider retry delays up to an hour, with at most eight claimed attempts. Rate-limit and authorization errors pause the rest of the batch. To stay inside Resend’s 24-hour duplicate-protection window, previously attempted messages stop retrying after 23 hours. A crashed worker can resume using the same request without creating a new event or key.

Delivery state is stored on the notification (`emailStatus`, attempt count, next attempt time, provider ID, and a sanitized failure code). `SENT` means Resend accepted the request; this feature does not consume delivery/bounce webhooks. Retries use the original message, so an alert first attempted while an auction was live may arrive after its status changes. Failed or skipped mail does not remove the in-app notification. No historical email backfill runs during deployment.

Authenticated endpoints:

| Route                                   | Method | Purpose                                                                                                                                                         |
| --------------------------------------- | ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/api/notifications`                    | GET    | Current account's paginated inbox; `view=unread` filters unread records; `cursor=<id>` loads older events; `summary=1` returns only account ID and unread count |
| `/api/notifications`                    | PATCH  | Mark owned records read using `{ "ids": ["<id>"] }`, or mark older records using `{ "all": true, "before": "<ISO timestamp>" }`                                 |
| `/api/pusher/auth`                      | POST   | Authorize the signed-in account's `private-user-<id>` channel; accepts Pusher's form-encoded `socket_id` and `channel_name`                                     |
| `/api/account/saved-searches`           | PATCH  | Set whether the signed-in buyer saves a search with `{ "search": { "query": "911", "noReserve": false }, "saved": true }` |
| `/api/account/notification-preferences` | PATCH  | Save boolean preferences for the current account (`outbidEmailsEnabled`, `endingSoonEmailsEnabled`, `reviewEmailsEnabled`, `auctionStartEmailsEnabled`, `auctionResultEmailsEnabled`, `completionEmailsEnabled`, `savedSearchEmailsEnabled`)         |

### Auction result emails

Finalization queues a result email for the seller and, on a sale, the winning bidder. Other bidders still receive their in-app notification. Sold emails include the winning price and link through sign-in to **Purchases & sales** for contact details. Unsold emails tell the seller whether the auction received no bids or the highest bid fell short of the reserve, with a link to the listing.

The notification worker checks the recorded result, recipient, unread status, and **Auction Results** preference on every attempt. Turning this preference off also suppresses queued result emails. Ending-soon preferences are independent. The provider key is `auction-result/<notification-id>`.

Before deploying, use the [audited adoption flow](docs/prisma-8-migration.md#database-management-rehearsal) to add `result` to the `Notification.kind` validator and the optional `User.auctionResultEmailsEnabled` field. Missing preferences default to enabled. Existing results are not emailed retroactively.

### Ending-soon reminders

Auctions in their final hour generate one in-app reminder per watcher or bidder (including the leading bidder, excluding the seller). The same event queues an optional email. Overlapping runs and retries use stable notification keys; an auction is marked as reminded in the same transaction as its notifications. Each auction is reminded once, so watching or bidding after that batch does not generate another reminder.

`GET /api/cron/ending-soon-reminders` requires `Authorization: Bearer <CRON_SECRET>` and runs every minute via `vercel.json`. It processes up to 100 auctions within a 40-second work budget and returns `checked`, `queued` (auctions processed), `skipped`, `failed`, and `hasMore`. Missing reminder fields on existing MongoDB listings are treated as unreminded. On other hosts, schedule this endpoint every minute alongside the existing jobs.

Before deploying, follow the [audited adoption flow](docs/prisma-8-migration.md#database-management-rehearsal) to apply the updated MongoDB schema/index. Reminder emails use the existing Resend configuration and `/api/cron/send-notification-emails` worker; in-app reminders work without email configuration. Accounts can independently disable reminder emails under `/account/notifications`, using `PATCH /api/account/notification-preferences` with `{ "endingSoonEmailsEnabled": false }`. This also suppresses queued emails. Before every reminder email attempt, the worker checks that the auction is still live and unexpired, the reminder is unread, and the recipient still watches or has bid. Retries preserve the original payload and provider idempotency key. Delivery timing depends on scheduler and email queue capacity.

## Deployment

1. Configure the environment variables on the deployment platform. Set `NEXTAUTH_URL` and OAuth callbacks to the production origin. BidLane redirects the apex domain to `www`, so set `NEXTAUTH_URL=https://www.bidlane.net`, the GitHub callback to `https://www.bidlane.net/api/auth/callback/github`, and the Google callback to `https://www.bidlane.net/api/auth/callback/google`. Start sign-in on that same host so OAuth cookies survive the round trip. Redeploy after updating server environment variables. Set `NEXT_PUBLIC_` values before building; changes to those values require a rebuild.
2. Ensure the deployment can reach MongoDB, Cloudinary, and Pusher.
3. Build the app with `npm run build`, which emits only the v8 contract offline before running the Next.js production build. On Vercel, use `npm run build` as the Build Command. Rehearse and audit database adoption before using the guarded `npm run db:push`; do not run raw CLI updates against a shared database.
4. On a Node.js host, run `npm start` to serve the build.
5. Configure scheduled auction starts and finalization. Use a Vercel plan that supports the one-minute jobs in the included configuration. On another host, schedule authenticated GET requests to `/api/cron/start-auctions`, `/api/cron/finalize-auctions` and `/api/cron/ending-soon-reminders` every minute, plus `/api/cron/completion-reminders` every 15 minutes. To enable optional notification emails, configure Resend, apply the updated Prisma schema, and also schedule `/api/cron/send-notification-emails` every minute. If email delivery is disabled, remove its entry from `vercel.json` to avoid scheduled `503` responses.

Local development does not run the Vercel schedule automatically. To exercise the cron route locally, send the same authenticated GET request using your configured `CRON_SECRET`.

## Troubleshooting

- **Database scripts cannot find `DATABASE_URL`:** Put it in the root `.env`; these scripts load `.env`, while `.env.local` is loaded by Next.js only.
- **MongoDB transaction errors:** Check that the database runs as a replica set and that the connection string, database user, and network access are correct.
- **Uploads fail:** Check sign-in, the 4 MB file cap, supported formats, Cloudinary credentials, and upload quota/asset collections. A `429` includes `Retry-After`; see the [cutover guide](docs/upload-cutover.md).
- **Live updates are missing:** Verify the Pusher app credentials and the `us2` cluster setting in both client and server configuration.
- **OAuth sign-in fails:** Check provider credentials and the callback URL for the current origin.
- **Auctions remain live after expiry:** Check the scheduler and its authorization header. The cron endpoint returns `401` when `CRON_SECRET` is absent or the header does not match.
- **Outbid emails are missing:** Check Resend credentials, verified sender, `NEXTAUTH_URL`, the email scheduler, and the account’s email preference. Inspect notification delivery fields with Prisma Studio: `PENDING` waits for its next attempt, `SENDING` has a recoverable lease, and `FAILED`/`SKIPPED` retain a reason code. A successful provider request is not proof of inbox delivery; inspect the Resend dashboard for delivery and bounce status.

## License

This project is private and proprietary.

Upload security deployment and preset cutover: [deployment guide](docs/upload-cutover.md).

Abuse prevention, request limits, and verification rollout: [deployment guide](docs/abuse-controls.md).
