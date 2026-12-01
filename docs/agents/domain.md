# Domain docs

BidLane uses a single-context layout. The root `GLOSSARY.md` defines domain terms, and `docs/adr/` holds architecture decision records.

## Code layers

Code sits in four layers: `domain/` (pure, client-safe), `prisma/` (data), `server/` (server-only I/O) and `app/` plus `proxy.ts` (routes and UI). Domain imports no other layer except type-only Prisma contract imports; data imports domain only; server imports domain and data; app imports domain and server, never data. Lint enforces this. See `docs/adr/0001-four-code-layers.md` before adding a module.

## Before exploring

Read the glossary and any ADRs relevant to the area you're working in. If either location is absent, continue. The domain-modeling workflow creates these files when the team settles terms or records decisions.

## Use the domain vocabulary

Use glossary terms in issue titles, proposals, hypotheses, and test names. If a term is missing, check how the project names the concept and bring genuine gaps to `/domain-modeling`.

If a proposal conflicts with an ADR, cite the decision and explain why it may be worth reopening.
