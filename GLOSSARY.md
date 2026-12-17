# BidLane

An online marketplace where sellers list vehicles and buyers bid on them in timed auctions.

## Auction lifecycle

**Listing**:
A vehicle a seller has submitted, together with its Auction. Before Submission it is a Draft.
_Avoid_: Vehicle (when you mean the auction), post

**Auction**:
The timed bidding on a Listing, from Approval to its Result.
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
The phase of an ended Auction whose highest bid met any Reserve.

**Unsold**:
The phase of an ended Auction that received no bids or whose highest bid did not meet the Reserve.
_Avoid_: Failed, reserve not met (that is only one of the two reasons)

**Auction group**:
Where a list files an Auction: Upcoming, Live (Open or Closing) or Results (Sold or Unsold). Worked out from the stored Auction alone; it never depends on the clock.
_Avoid_: Bucket, tab (the homepage's tabs include No Reserve, which is not an Auction group)

**Result**:
The recorded outcome of Finalization: sold or reserve not met.

**Finalization**:
Recording an Auction's Result once its deadline has passed.
_Avoid_: Ending the auction (sellers cannot end an auction early)

**Reserve**:
The seller's minimum sale price. An Auction with no Reserve sells to its highest bid.
_Avoid_: Minimum bid (that is the bid ladder)

**Extension**:
The rule that a bid placed in the final two minutes resets the deadline to two minutes after that bid.
_Avoid_: Anti-sniping, overtime

**Problem report**:
A private account of a problem with a Sold Auction’s handoff, submitted by the winning buyer or seller to BidLane. Each participant can have one active report per sale. Only the reporter and administrators outside the sale can see it.

**Resolution**:
An administrator’s message closing a Problem report. Only the reporter receives a Notification linking to the Resolution in Purchases & Sales. Internal notes stay with administrators. A Resolution leaves the Auction’s Result and shared completion checklist unchanged.

## Submitting a Listing

**Draft**:
A vehicle a seller is still describing, saved privately as they go and not yet submitted.
_Avoid_: Listing (before Submission), unpublished listing

**Submission**:
Handing in a Draft, which creates the Listing and sends it to Review. A Draft can be submitted once.
_Avoid_: Publishing (the Listing is not public until Approval)

**Relisting**:
Starting a private Draft from the seller’s own Unsold Auction. Submission creates a separate Listing for Review. The original Auction keeps its Result and bids.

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
A user who follows a Listing to hear about its Auction without bidding on it.
_Avoid_: Follower, subscriber

**Watchlist**:
The Listings a user is watching.
_Avoid_: Favourites, saved listings

**Saved search**:
A buyer’s search text and optional No Reserve filter. When a matching Listing becomes public at Approval, the buyer receives one Notification for that Listing, even if several searches match.

**Notification**:
A message saved to a user's account about a Listing they submitted, a Saved search match, a Problem report they filed or an Auction they bid on, sell or watch. Examples include a Review decision, being outbid, an ending-soon reminder, a Result or a Resolution.
_Avoid_: Alert; notification (when you mean a Real-time update)

**Email outbox**:
Where emails queued in the database, of every Email kind, are delivered from by scheduled jobs, so each is sent at most once and retried safely.
_Avoid_: Mailer, email queue (when you mean delivery)

**Email kind**:
One sort of email the Email outbox delivers, such as Notification emails or Recovery emails. A kind brings only what is its own: where its emails are queued, how often to retry them, whether one is still worth sending, and how to build it.
_Avoid_: Email type, template, channel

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
