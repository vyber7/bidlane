# Only writes that are unsafe to repeat get a key and the Uncertain write protocol

Any write whose response is lost might have committed. Full protection for it is expensive. The server stores a key with the write, so a repeat replays it instead of writing again (`server/platform/keyed-write`). The form holds it as an Uncertain write until a retry with the same key settles it (`app/hooks/client-write`). Each such write needs key storage, a rule for comparing a repeat with what was stored, and tests for every replay path. So a write gets this protection only when repeating it would cause harm:

- **It would duplicate something other people see or act on:** a bid or a comment.
- **It would lose or overwrite the user's work:** Draft saves, Corrections and Submission. A Submission needs no separate key, because the Draft revision it names identifies it.

Every other write is designed so that sending it again is safe. It goes as a plain request, and a failure is shown as an error the user can retry. Such a write can be uncertain too, but it needs no protocol, because a retry cannot do harm. A write is safe to repeat when it:

- **Sets a state rather than adding one:** watching a Listing, read status, notification preferences, the profile.
- **Is refused once it has taken effect,** because it moves a state forward or names the revision it was made at: starting an Auction ("already started"), a Review decision, deleting a Draft, registering an email address, verifying an email address.
- **Is deduplicated where it takes effect:** a Listing view counts each viewer once, and the contact form's id is the email provider's idempotency key, so a repeat never sends a second email.
- **Leaves only something unused when repeated:** a repeated upload adds a file nothing refers to.

## Consequences

- A new write starts as a plain request. Before giving it a key, name the harm a repeat would cause and say why the write cannot be made safe to repeat instead. Setting a state or naming a revision is cheaper than a key, and should be preferred.
- A write moves into the keyed group when what it does changes. For example, if watching a Listing started notifying the seller, a repeat would notify them twice, so the watch would need a key, or its Notification would need deduplicating.

## Considered Options

- **Every write gets a key and the protocol.** Uniform, but most writes would gain key storage, replay comparisons and tests without any visible benefit to users, and every new feature would pay the same cost.
- **Only bids get it, because they involve money.** On an unreliable connection, comments would then be posted twice in public and Draft or Correction edits could be lost or applied twice.
