# Failed handoffs: rollout and recovery

An independent administrator can declare a permanent **Failed handoff** while
resolving a Problem report. The domain rules are in [GLOSSARY.md](../GLOSSARY.md)
and the product specification is issue #176. This guide covers deployment,
smoke checks and recovery. It deploys nothing by itself.

## What changes in the database

| Store | Change | Backfill |
| --- | --- | --- |
| `Listing` validator | Adds optional `handoffFailedAt` (date) and `handoffFailureCategory` (one of six Failure category keys). | None. A missing field means the Handoff has not failed. |
| `ProblemReport` (native, no validator) | The originating report's `resolve` history entry can carry a private `failure` record. | None. |
| `Notification` | Handoff failure notifications use the existing `completion` kind, the event key `handoff-failed:<listingId>` and the existing unique `Notification_userId_eventKey_key` index. They are in-app only. | None. |

The feature needs no new indexes or collections. MongoDB must run as a replica
set, because a declaration commits in one transaction.

## Deployment order

1. **Back up and rehearse.** Against a restored copy and then the target, run
   `npm run db:audit`, `npm run db:native:indexes` and `npm run db:plan`. The
   only planned operation should widen the Listing validator. Stop if the plan
   blocks anything or lists another collection. See the
   [audited adoption flow](prisma-8-migration.md#database-management-rehearsal).
2. **Adopt the validator before any writer.** Run `npm run db:push`, then confirm
   that a follow-up `npm run db:plan` is empty. The new fields are optional, so the
   running application keeps working against the widened validator.
3. **Deploy the application and the generated contract together.** One release
   contains every compatible reader and writer: Purchases & Sales, the listing
   page, the checklist API, the Completion reminder and email workers, Relisting,
   marketplace analytics, and the administrator queue and route. Older Sold
   records without the new fields keep their existing behaviour.
4. **Run the smoke checks below** before announcing the feature to administrators.

### Production adoption status

On 2026-12-17, against the production database (the root `.env` connection, as
recorded in the [production adoption status](prisma-8-production-cutover.md#production-adoption-status)):

| Step | Result |
| --- | --- |
| `npm run db:audit`, `npm run db:native:indexes` | Ready. Ten managed collections, zero incompatible documents, no index issues. |
| `npm run db:plan` | Ready. One operation, widening the Listing validator with `handoffFailedAt` and `handoffFailureCategory`. Nothing blocked, no missing privileges. |
| `npm run db:rehearse-copy` | Ready. A private archive of all 19 collections (273 documents) outside Git. On the restored copy, the same single operation applied, a repeat plan was empty, data and indexes were preserved, and all ten ORM reads passed. Production received no writes. |
| `npm run db:push` | Applied, verified and signed after a repeat plan matched. |
| Follow-up `npm run db:plan` | Ready with zero operations. Document counts unchanged. |

Steps 3 and 4 of the deployment order (application release and smoke checks)
follow the merge of the feature.

## Smoke checks

Run these in production without declaring a real failure:

- As an administrator outside the sale, open **Administration → Problem reports**.
  An active report shows **Resolve Report** and **Resolve and Declare Failed Handoff**.
- Fill in the declaration form, choose **Review Declaration**, check that the
  confirmation names the vehicle and lists the consequences, then choose
  **Cancel**. The report and the Handoff stay unchanged.
- Sign in as an administrator who bought or sold a vehicle. Reports about that
  sale do not appear in their queue.
- **Administration → Marketplace analytics** shows the Handoffs section, and the
  sell-through rate matches the previous release.
- The finalize, reminder and notification-email cron routes return without
  failures, and `npm run db:audit` stays ready.

To exercise a complete declaration, use a staging copy or a disposable database
with the browser journey in `e2e/failed-handoff.spec.ts`.

## Recovery: stop new declarations

A declaration is permanent, and no tool reverses one. If declarations must stop:

1. In `app/api/admin/reports/route.ts`, change the body schema from
   `reportActionSchema` to `ordinaryReportActionSchema`. The route then refuses
   declarations with `400` and keeps review, notes and ordinary Resolution.
2. In `app/admin/reports/page.tsx`, pass `canDeclare={false}` to `ReportActions`
   to hide the action.
3. Release only that change through the normal build and deployment. There is
   no runtime switch, so declarations stay available until the new build is live.

Do **not** roll back the validator, the contract or the rest of the application,
and do not edit `handoffFailedAt` by hand. Earlier code ignores the failure
fields, so it would reopen frozen checklists, resume Completion reminders and
block Relisting for sales that already failed. Recorded decisions, report
history, cancelled reminders and Notifications stay as they are. Keep the
compatible readers, workers and checklist guards running.

## Verification

- Unit and component tests: `npm test -- domain/schemas/problem-report.test.ts app/api/admin/reports app/admin/reports`.
- MongoDB integration tests, with a loopback replica set in `NATIVE_TEST_DATABASE_URL`:
  `npm test -- prisma/native/auctions.integration.test.ts prisma/native/completion.integration.test.ts prisma/reads/marketplace-analytics.integration.test.ts`.
  They cover rollback after each partial write, lost responses, competing
  reports, checklist races, reminder claims and notification counts.
- Browser journey, with a `bidlane_test_e2e_` database in `E2E_MONGODB_URL` after
  `npm run build`: `npm run test:e2e -- e2e/failed-handoff.spec.ts`. It runs
  separate buyer, seller, independent administrator and unrelated viewer
  sessions under strict validators.
