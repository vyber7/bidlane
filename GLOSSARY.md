# BidLane

An online marketplace where sellers list vehicles and buyers bid on them in timed auctions.

## Auction lifecycle

**Listing**:
A vehicle a seller has submitted, together with its Auction. Before Submission it is a Draft.
_Avoid_: Vehicle (when you mean the auction), post

**Auction**:
The timed bidding process for a **Listing**. It enters the **Upcoming** phase at **Submission** and ends when **Finalization** records its **Result**.
_Avoid_: Sale (an Auction may end unsold)

**Auction phase**:
Where an Auction stands right now: Upcoming, Open, Closing, Sold or Unsold.
_Avoid_: Status (the stored field holds only Upcoming, Live and Ended)

**Upcoming**:
The phase before bidding starts, including during Review.
_Avoid_: Scheduled, pending

**Scheduled start**:
The seller’s instruction to open bidding automatically on an approved Upcoming Listing at a future time. The seller can reschedule or cancel it before that time. A Correction or Changes requested cancels it.

**Open**:
The phase in which the Auction is live and its deadline has not passed. Bidding may still be blocked, for example while the auction is not fully configured.
_Avoid_: Active, live (when you mean bids can be placed)

**Closing**:
The phase after the deadline has passed but before Finalization has recorded a Result. It normally lasts seconds.
_Avoid_: Finalizing, expired, bidding closed

**Sold**:
The phase of an ended **Auction** with a winning bid that met any **Reserve**. The public **Result** stays **Sold** even after a **Failed handoff**.

**Unsold**:
The phase of an ended Auction that received no bids or whose highest bid did not meet the Reserve.
_Avoid_: Failed, reserve not met (that is only one of the two reasons)

**Auction group**:
Where a list files an Auction: Upcoming, Live (Open or Closing) or Results (Sold or Unsold). Worked out from the stored Auction alone; it never depends on the clock.
_Avoid_: Bucket, tab (the homepage's tabs include No Reserve, which is not an Auction group)

**Result**:
The outcome of an **Auction** recorded at **Finalization**, either **Sold** or **Unsold**.

**Finalization**:
Recording an Auction's Result once its deadline has passed.
_Avoid_: Ending the auction (sellers cannot end an auction early)

**Reserve**:
The seller's minimum sale price. An Auction with no Reserve sells to its highest bid.
_Avoid_: Minimum bid (that is the bid ladder)

**Extension**:
The rule that a bid placed in the final two minutes resets the deadline to two minutes after that bid.
_Avoid_: Anti-sniping, overtime

## Post-auction handoff

**Handoff**:
The process of settling a sale directly between the seller and a distinct, recorded winning buyer after an **Auction** ends **Sold**. Only the winning buyer, seller and authorized administrators can see whether the **Handoff** has failed.
_Avoid_: Shipment, delivery (when referring to the whole **Handoff**)

**Completion checklist**:
The winning buyer’s and seller’s shared, private record of **Payment**, **Paperwork** and **Pickup**. After a **Failed handoff**, both parties can still see the checklist but neither can change it.

**Payment**:
The **Completion checklist** step for the seller’s receipt of the agreed payment.

**Paperwork**:
The **Completion checklist** step for the exchange of the title, bill of sale and any other agreed documents.

**Pickup**:
The **Completion checklist** step for transfer of the vehicle and keys to the buyer or their transporter.

**Confirmation**:
One party’s statement that a **Completion checklist** step has taken place. A step is complete when both parties confirm it, and each party can withdraw only their own **Confirmation**.

**Transaction complete**:
The state of a **Handoff** with all six **Confirmations** in place unless an administrator has declared a **Failed handoff**. Withdrawing a **Confirmation** reopens the step and the **Handoff**.
_Avoid_: Sold, verified by BidLane

**Failed handoff**:
A permanent outcome that supersedes **Transaction complete**, preserves all existing **Confirmations** and allows **Relisting** while the **Auction** remains **Sold**. It takes effect only through a **Failure declaration**.
_Avoid_: **Unsold**, failed auction

**Failure declaration**:
A decision only an administrator outside the sale can make while resolving a **Problem report** about the **Handoff**. The administrator must provide a **Failure reason** and separately confirm the permanent **Failed handoff** before closing the report.
_Avoid_: **Confirmation** (reserved for a buyer’s or seller’s checklist step)

**Account sanction**:
A restriction on a participant’s account, such as a suspension or a limit on bidding, that requires a separate administrator decision. A **Failure declaration** alone leaves both participants’ account standing unchanged, regardless of the **Failure category**.

**Failure reason**:
The administrator’s grounds for a **Failure declaration**, requiring both a **Failure category** and a free-text explanation, even for Other. Only administrators outside the sale can see this record, which includes the administrator’s identity and decision time and stays separate from the reporter’s **Resolution** message.

**Failure category**:
The administrator’s classification of why the **Handoff** failed, independent of the category the reporter chose for the **Problem report**. The choices are Buyer failed to pay, Seller refused to complete the sale, Vehicle misrepresentation, Payment reversal, Mutual withdrawal and Other.

**Completion reminder**:
A **Notification** listing a participant’s outstanding steps, sent once after 72 hours of inactivity since **Finalization** or the last **Completion checklist** change. Reminders stop permanently upon a **Failed handoff**.

**Handoff failure notification**:
A **Notification** to both the winning buyer and seller that their **Handoff** has permanently ended in failure. It discloses neither the **Problem report** nor the private **Resolution**.

**Problem report**:
A private account of a **Handoff** problem visible only to the reporter and administrators outside the sale. The winning buyer and seller can each file a new report whenever they have no active report for that **Handoff**, even after **Transaction complete** or a **Failed handoff**.

**Resolution**:
An administrator’s decision closing one **Problem report** while leaving any other active report open for its own **Resolution**, even when the administrator declares a **Failed handoff**. Only the reporter receives a **Notification** linking to the administrator’s message, and internal notes stay private to administrators.

## Marketplace analytics

**Sell-through rate**:
The share of finalized **Auctions** that ended in the reporting period with a **Sold** **Result**. A later **Failed handoff** leaves this rate unchanged.

**Handoff completion rate**:
The share of **Handoffs** currently **Transaction complete** among those whose **Auctions** ended in the reporting period. A withdrawn **Confirmation** or a **Failure declaration** removes the **Handoff** from the completed count.

**Median time to completion**:
The median duration from **Finalization** to the latest of the six current **Confirmations** for **Handoffs** that are **Transaction complete** and have a recorded **Finalization** time.

**Stalled handoff**:
An incomplete **Handoff** whose **Completion reminder** deadline has arrived, even if the reminder has already been sent. Each stalled **Handoff** counts once overall and once for each step still missing either **Confirmation**. A checklist change restarts the 72-hour clock. A **Failed handoff** cannot be stalled.

**Problem report rate**:
The share of **Handoffs** with at least one **Problem report** among those whose **Auctions** ended in the reporting period. Reports from either participant count, including resolved reports. Multiple reports on one **Handoff** count once.

**Handoff failure rate**:
The share of **Handoffs** declared failed, visible only to administrators. Each **Handoff** counts once in the period when its original **Auction** ended, even if an administrator declares the failure later.

**Handoff failures by category**:
An administrator-only breakdown showing each **Failure category**’s count and share of all **Failed handoffs** whose original **Auctions** ended in the reporting period. Each **Failed handoff** counts once under the category chosen by the declaring administrator, with no individual identities or written explanations shown.

## Submitting a Listing

**Draft**:
A vehicle a seller is still describing, saved privately as they go and not yet submitted.
_Avoid_: Listing (before Submission), unpublished listing

**Submission**:
Handing in a Draft, which creates the Listing and sends it to Review. A Draft can be submitted once.
_Avoid_: Publishing (the Listing is not public until Approval)

**Relisting**:
Starting a private **Draft** from the seller’s own **Listing** after an **Unsold** **Result** or a **Failed handoff**, with the option to revise the vehicle details and **Reserve**. In both cases, **Submission** creates a separate **Listing** for fresh **Review**, leaving the original **Auction**’s bids, **Result** and any private **Handoff** history intact.

**Review**:
An administrator's check of a submitted Listing, ending in Approval or Changes requested.
_Avoid_: Moderation

**Awaiting review**:
The state of a Listing after Submission or a Correction, until Review ends. The Listing is hidden from the public.
_Avoid_: Pending

**Approval**:
The Review outcome that makes an Upcoming Listing public and lets its seller start the Auction.
_Avoid_: Publishing, accepted

**Changes requested**:
The Review outcome that keeps the Listing hidden from the public and returns it to the seller with a note on what to fix.
_Avoid_: Rejected, declined

**Correction**:
Any seller change to a submitted Listing before bidding opens. Every Correction, even to a single photo, returns the Listing to Awaiting review.
_Avoid_: Edit, revision

## Following an Auction

**Watcher**:
A user who follows a **Listing** for updates about its **Auction**, whether or not they have bid.
_Avoid_: Follower, subscriber

**Watchlist**:
The Listings a user is watching.
_Avoid_: Favourites, saved listings

**Saved search**:
A buyer’s search text and optional No Reserve filter. When a matching Listing becomes public at Approval, the buyer receives one Notification for that Listing, even if several searches match.

**Notification**:
A message saved to a user’s account about a **Listing** they submitted, a **Saved search** match, a **Problem report** they filed, their **Handoff** or an **Auction** they bid on, sell or watch. Examples include a **Review** decision, being outbid, an ending-soon reminder, a **Result**, the other party’s **Confirmation**, a **Completion reminder** or a **Resolution**.
_Avoid_: Alert; notification (when you mean a Real-time update)

**Email outbox**:
Where emails queued in the database, of every Email kind, are delivered from by scheduled jobs, so each is sent at most once and retried safely.
_Avoid_: Mailer, email queue (when you mean delivery)

**Email kind**:
One sort of email the Email outbox delivers, such as Notification emails or Recovery emails. A kind brings only what is its own: where its emails are queued, how often to retry them, whether one is still worth sending, and how to build it.
_Avoid_: Email type, template, channel

**Email preference**:
A per-User switch that allows the emails for one kind of **Notification**. Each is either _on by default_ or _opt-in_, and a missing stored value means its default. Turning one off never removes the in-app Notification.
_Avoid_: Notification setting, subscription, unsubscribe

**Recovery email**:
An email that helps a user get back into their account: a password reset link, or a notice that their password was changed. A reset email carries a working link, so it is never stored.
_Avoid_: Reset mail, auth email, transactional email

**Real-time update**:
A change shown to people viewing a Listing, or to one signed-in user, without reloading. It can be missed, so it is never the record of what happened.
_Avoid_: Live update, push, broadcast

## Saving changes

**Uncertain write**:
A user's write whose outcome the browser cannot know, because no response arrived, the request timed out, was rate limited or hit a server error. It might have committed, so it is settled only by replaying it with the same key and the same request, before anything newer is sent.
_Avoid_: Failed save (when it might have committed), lost request

**Rejected write**:
A write the server definitely refused, so it did not commit. The user may change it and send a fresh write.
_Avoid_: Uncertain (for a refusal), error (when you mean a refusal)

## Interface copy

**Copy case**:
Buttons, button-styled links, and headings use Title Case ("Place a Bid", "Review Your Bid"). Body text, eyebrows, badges, navigation link lists, links inside sentences, and headlines written as full sentences ("Great cars. Worth the chase.") use sentence case.
_Avoid_: Mixing cases within one kind of control
