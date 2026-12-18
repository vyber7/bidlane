# Domain docs

BidLane uses a single-context layout. The root `GLOSSARY.md` defines domain terms, and `docs/adr/` holds architecture decision records.

## Code layers

Code sits in four layers: `domain/` (pure, client-safe), `prisma/` (data), `server/` (server-only I/O) and `app/` plus `proxy.ts` (routes and UI). Domain imports no other layer except type-only Prisma contract imports; data imports domain only; server imports domain and data; app imports domain and server, never data. Lint enforces this. See `docs/adr/0001-four-code-layers.md` before adding a module.

## Before exploring

Read the glossary and any ADRs relevant to the area you're working in. If either location is absent, continue. The domain-modeling workflow creates these files when the team settles terms or records decisions.

## Use the domain vocabulary

Use glossary terms in issue titles, proposals, hypotheses, and test names. If a term is missing, check how the project names the concept and bring genuine gaps to `/domain-modeling`.

If a proposal conflicts with an ADR, cite the decision and explain why it may be worth reopening.

## Engineering terminology

Keep delivery mechanics and write outcomes out of the marketplace glossary.

- The [Email outbox](../../server/email/email-outbox.ts) delivers queued mail through scheduled workers. Each **Email kind** supplies its queue, retry policy, eligibility check and message builder. Notification emails reuse the saved message on retry. A **Recovery email** contains a password reset link or a password change notice. The worker rebuilds recovery messages so a working reset link is never stored. See [Password recovery](../../README.md#password-recovery).
- An **Uncertain write** may have committed. For operations covered by [ADR 0002](../adr/0002-keys-only-for-writes-unsafe-to-repeat.md), retry the same request with the same key before sending a newer change. A **Rejected write** definitely did not commit, so the user can edit and submit a fresh request. See [how the client classifies failures](../../app/hooks/failed-write.ts).

## Interface copy

Use title case for buttons, links styled as buttons and headings, such as “Place a Bid” and “Review Your Bid”.

Use sentence case for body text, eyebrows, badges, navigation lists, inline links and headlines written as full sentences, such as “Great cars. Worth the chase.”
