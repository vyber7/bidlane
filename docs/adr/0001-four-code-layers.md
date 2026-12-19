# Code is split into four layers with enforced import directions

Non-route code had grown into one flat library folder, the Prisma repositories imported types from account pages, and route handlers reached into the repositories for transaction errors. We split the code into four layers, each with one import direction, and enforce the directions in lint (`no-restricted-imports` in `eslint.config.mjs`) so a wrong import fails CI with a message naming the right layer:

| Layer  | Folder                                         | May import                                                     |
| ------ | ---------------------------------------------- | -------------------------------------------------------------- |
| domain | `domain/`                                      | nothing from other layers, except type-only Prisma contract imports |
| data   | `prisma/`                                      | domain                                                         |
| server | `server/`                                      | domain, data                                                   |
| app    | `app/` and `proxy.ts`                          | domain, server                                                 |

Domain code is pure and safe to import from client components. Server code does I/O and is grouped by area; page-facing reads live in `server/queries`. The app reaches data only through server queries, commands and the repository entry points in `server/platform`.

## Consequences

- **Contract exception.** Stored row types (`Listing`, `Bid`, `Notification` in `domain/types/database.ts`) are defined by the emitted Prisma contract, so domain may `import type` from `@/prisma/v8/contract.d`. Any runtime import of the contract, the client or a repository from domain is a lint error.
- **HTTP is decided only in app.** Server commands and queries return typed outcomes: success, or a refusal naming its reason. Routes are built with the route adapter (`app/api/route-adapter`), which maps each refusal to HTTP through the route's exhaustive table and answers unexpected errors. A refusal answers `{ error }`; only reasons the route lists in `codes`, because its client acts on them, add `code`. Lint forbids building responses, importing `next/server` and using HTTP statuses in `server/` (`no-restricted-syntax` and `no-restricted-imports`). Reading another service's response status is allowed only in the module that calls that service: `server/email/resend-email.ts` (Resend), `server/uploads/server-upload.ts` (Cloudinary) `server/auth/github-userinfo.ts` (GitHub) and `server/auth/twilio-verify.ts` (Twilio Verify). NextAuth and the Pusher auth route speak their own protocols, so they do not use the adapter.
- **Private failures log only the error's type.** Every other unexpected failure is logged with its error and context. Routes marked `private` log a warning with the error's type alone, because their errors can carry personal data or secrets, such as email addresses, tokens and message text (`new-listing`, `account/saved-searches`, `listing/[id]/reports`, `listing/[id]/completion`, `listing/[id]/relist`, `admin/reports`, `contact`, `account/marketplace-registration`, `account/verify-email`, `verify-email`, `forgot-password`, `reset-password`, `cron/send-notification-emails`, `cron/send-recovery-emails`). They still answer 500.
- **Tests are exempt from the layer rules** (`*.test.ts(x)`), because integration tests drive routes and repositories together for setup. The Pusher and zod rules still apply to them.
- When the data layer needs something the server layer owns, move it to domain if it is pure, or have the server layer pass it in. Do not import upwards.
- **A few server modules are client-safe by design.** Client components import `server/platform/logger` and the subscribe side of real-time updates (`server/realtime/client`, `server/realtime/catalog` and `server/realtime/pusher-browser-transport`). They live in `server/` because they belong to its areas, not because they do server I/O, so they must not gain server-only dependencies (repositories, `next/headers`, secrets, the Pusher server SDK). Anything server-only goes in a separate module.
- **The Pusher transports** (`server/realtime/pusher-*-transport.ts`) are the only files allowed to import Pusher; the layer and zod rules still apply to them.
