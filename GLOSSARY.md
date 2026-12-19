# BidLane

An online marketplace where sellers list vehicles and buyers bid on them in timed auctions.

## Auction lifecycle

**Listing**:
A seller’s submitted vehicle description together with its **Auction**. Before **Submission**, the description is a private **Draft**.
_Avoid_: Vehicle (when you mean the auction), post

**Auction**:
The timed bidding process for a **Listing**. It enters the **Upcoming** phase at **Submission** and ends when **Finalization** records its **Result**.
_Avoid_: Sale (an Auction may end unsold)

**Auction phase**:
The current stage of an **Auction**. The five phases are **Upcoming**, **Open**, **Closing**, **Sold** and **Unsold**.
_Avoid_: Status (when referring to the current phase)

**Upcoming**:
The **Auction phase** before bidding starts, including time spent in **Review**.
_Avoid_: Scheduled, pending

**Scheduled start**:
The future time a seller chooses for bidding to open automatically on an approved **Upcoming** **Listing**. The seller can reschedule or cancel it before that time, and a **Correction** or a decision of **Changes requested** cancels it.

**Open**:
The **Auction phase** after an **Auction** goes live and before its bidding deadline. An **Open** **Auction** may still be unable to accept bids if its bidding terms are incomplete.
_Avoid_: Active, live (when you mean bids can be placed)

**Closing**:
The **Auction phase** from the bidding deadline until **Finalization**.
_Avoid_: Finalizing, expired, bidding closed

**Sold**:
The phase of an ended **Auction** with a winning bid that met any **Reserve**. The public **Result** stays **Sold** even after a **Failed handoff**.

**Unsold**:
The final **Auction phase** when there were no bids or the highest bid fell short of the **Reserve**.
_Avoid_: Failed, reserve not met (that is only one of the two reasons)

**Auction group**:
A category for grouping **Auctions** by phase. Upcoming covers **Upcoming**, Live covers **Open** and **Closing**, and Results covers **Sold** and **Unsold**.
_Avoid_: Bucket, tab

**Result**:
The outcome of an **Auction** recorded at **Finalization**, either **Sold** or **Unsold**.

**Finalization**:
The recording of an **Auction**’s **Result** once its bidding deadline has passed.
_Avoid_: Ending the auction (sellers cannot end an auction early)

**Reserve**:
The seller’s minimum sale price. In an **Auction** without a **Reserve**, the highest bid wins if anyone bids.
_Avoid_: Minimum bid (that is the bid ladder)

**Extension**:
A change to an **Auction**’s deadline when a bid arrives in the final two minutes. The new deadline is two minutes after that bid.
_Avoid_: Anti-sniping, overtime

## Registration

**Marketplace registration**:
An account’s single private registration, shared by buying and selling: its self-reported full legal name, its verified mobile number and each separately accepted agreement. One phone verification serves both **Bidder registration** and **Seller registration**, and accepting one agreement never accepts the other.
_Avoid_: Account registration (that is signing up), Bidder registration (for the shared registration)

**Bidder registration**:
The buying side of a **Marketplace registration**: its verified contact details and acceptance of the current bidding agreement. New bids also require verified email and remain subject to any **Account sanction**. It establishes neither identity nor ability to pay.

**Seller registration**:
The selling side of a **Marketplace registration**: verified email, its verified contact details and acceptance of the current seller agreement. It checks contact access and records the seller’s commitments, but establishes neither identity nor authority to sell a particular vehicle. It never grants **Approval** or lifts an **Account sanction**.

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
A private restriction on either new bids or selling, imposed separately by an administrator outside the sale after **Resolution** of a **Problem report**. A selling restriction prevents **Submission** and starting or scheduling **Auctions**. It cancels existing **Scheduled starts**. Each restriction ends at its stated time or when lifted. A **Failure declaration** alone leaves both participants’ standing unchanged.

**Failure reason**:
The administrator’s grounds for a **Failure declaration**, requiring both a **Failure category** and a free-text explanation, even for Other. Only administrators outside the sale can see this record, which includes the administrator’s identity and decision time and stays separate from the reporter’s **Resolution** message.

**Failure category**:
The administrator’s classification of why the **Handoff** failed, independent of the category the reporter chose for the **Problem report**. The choices are Buyer failed to pay, Seller refused to complete the sale, Vehicle misrepresentation, Payment reversal, Mutual withdrawal and Other.

**Completion reminder**:
A **Notification** each participant with outstanding steps receives once per period of inactivity, after 72 hours without a **Completion checklist** change. The clock starts at **Finalization**, restarts with each checklist change and stops permanently upon a **Failed handoff**.

**Handoff failure notification**:
A **Notification** to both the winning buyer and seller that their **Handoff** has permanently ended in failure. It discloses neither the **Problem report** nor the private **Resolution**.

**Problem report**:
A private account of a **Handoff** problem visible only to the reporter and administrators outside the sale. The winning buyer and seller can each file a new report whenever they have no active report for that **Handoff**, even after **Transaction complete** or a **Failed handoff**.

**Resolution**:
An administrator’s decision closing one **Problem report** while leaving any other active report open for its own **Resolution**, even when the administrator declares a **Failed handoff**. Only the reporter receives a **Notification** linking to the administrator’s message, and internal notes stay private to administrators.

## Marketplace analytics

**Reporting period**:
The time range used to group finalized **Auctions** and their **Handoffs** by the final bidding deadline, including any **Extension**. A later **Finalization** or change to the **Handoff** leaves both in the same period.

**Sell-through rate**:
The share of finalized **Auctions** in the **Reporting period** with a **Sold** **Result**. A later **Failed handoff** leaves this rate unchanged.

**Handoff completion rate**:
The share of **Handoffs** in the **Reporting period** that are currently **Transaction complete**. A withdrawn **Confirmation** or a **Failure declaration** removes the **Handoff** from the completed count.

**Median time to completion**:
The median duration from **Finalization** to the latest of the six current **Confirmations** for **Handoffs** that are **Transaction complete** and have a recorded **Finalization** time.

**Stalled handoff**:
An incomplete **Handoff** that has reached its **Completion reminder** deadline and has no **Failure declaration**, even if the reminder has already been sent. It counts once overall and once for each step missing one or both **Confirmations**.

**Problem report rate**:
The share of **Handoffs** in the **Reporting period** with at least one **Problem report**. Reports from either participant count, including resolved reports, and multiple reports on one **Handoff** count once.

**Handoff failure rate**:
The share of **Handoffs** in the **Reporting period** declared failed, visible only to administrators. Each **Failed handoff** counts once, even if an administrator declares the failure later.

**Handoff failures by category**:
An administrator-only breakdown showing each **Failure category**’s count and share of all **Failed handoffs** in the **Reporting period**. Each **Failed handoff** counts once under the category chosen by the declaring administrator, with no individual identities or written explanations shown.

## Submitting a Listing

**Draft**:
A seller’s private description of a vehicle before **Submission**.
_Avoid_: Listing (before Submission), unpublished listing

**Submission**:
The one-time act of sending a **Draft** for **Review**, creating a **Listing**.
_Avoid_: Publishing (the Listing is not public until Approval)

**Relisting**:
Starting a private **Draft** from the seller’s own **Listing** after an **Unsold** **Result** or a **Failed handoff**, with the option to revise the vehicle details and **Reserve**. In both cases, **Submission** creates a separate **Listing** for fresh **Review**, leaving the original **Auction**’s bids, **Result** and any private **Handoff** history intact.

**Review**:
A check of a submitted **Listing** by an administrator other than its seller, ending in **Approval** or **Changes requested**.
_Avoid_: Moderation

**Awaiting review**:
The state of a **Listing** after **Submission** or a **Correction** until **Review** ends. The **Listing** remains hidden from the public.
_Avoid_: Pending

**Approval**:
The **Review** decision that makes an **Upcoming** **Listing** public and lets its seller start the **Auction**.
_Avoid_: Publishing, accepted

**Changes requested**:
The **Review** decision that returns a **Listing** to the seller with a note on what to fix and keeps it hidden from the public.
_Avoid_: Rejected, declined

**Correction**:
A seller’s change to a submitted **Listing**, allowed only before bidding opens and before any **Scheduled start** arrives, even if bidding opens late. Every **Correction**, even to a single photo, returns the **Listing** to **Awaiting review**.
_Avoid_: Edit, revision

## Following an Auction

**Watcher**:
A user who follows a **Listing** for updates about its **Auction**, whether or not they have bid.
_Avoid_: Follower, subscriber

**Watchlist**:
The **Listings** a user watches.
_Avoid_: Favourites, saved listings

**Saved search**:
A buyer’s saved search text and optional No Reserve filter. When **Approval** makes a matching **Listing** public, the buyer receives one **Notification** for that **Listing**, even if several searches match.

**Notification**:
A message kept in a user’s account about their **Listing**, **Saved search**, **Problem report**, **Handoff** or an **Auction** they run, bid on or watch. Examples include a **Review** decision, an outbid notice and a **Completion reminder**.
_Avoid_: Alert, **Real-time update**

**Email preference**:
A user’s choice to receive emails for a particular kind of **Notification**. Some emails are on by default and others require opting in, but the **Notification** always remains in the user’s account.
_Avoid_: Notification setting, subscription, unsubscribe

**Real-time update**:
A change shown immediately to people viewing a **Listing** or to an individual user. Someone who misses the update can still find any related **Notification** in their account.
_Avoid_: Live update, push, broadcast
