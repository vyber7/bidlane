import type { EmailPreference } from "@/domain/notifications/email-preferences";

/** The copy for each Email preference, in the order the settings page shows them. */
export const emailPreferenceSettings = {
  outbidEmailsEnabled: {
    title: "Outbid Emails",
    description: "Get an email when another bidder takes the lead, even when you’re away from BidLane.",
    label: "Email me when I’m outbid",
    topic: "outbid",
  },
  endingSoonEmailsEnabled: {
    title: "Ending-Soon Reminders",
    description: "Get a reminder in the final hour of auctions you watch or bid on.",
    label: "Email me when auctions are ending soon",
    topic: "ending-soon",
  },
  reviewEmailsEnabled: {
    title: "Listing Reviews",
    description: "Find out when an admin approves your listing or requests changes.",
    label: "Email me when my listing is reviewed",
    topic: "listing review",
  },
  auctionStartEmailsEnabled: {
    title: "Auction Starts",
    description: "Get a reminder in the hour before a scheduled auction and an email when bidding opens on vehicles you watch.",
    label: "Email me about watched auction starts",
    topic: "auction start",
  },
  savedSearchEmailsEnabled: {
    title: "Saved Searches",
    description: "Hear about new listings that match any of your saved searches.",
    label: "Email me about matching listings",
    topic: "saved search",
  },
  completionEmailsEnabled: {
    title: "Completion Reminders",
    description: "Get an email when the other party confirms a step or when your handoff has stalled for 72 hours and you still have steps to confirm.",
    label: "Email me about handoff progress and reminders",
    topic: "handoff",
  },
  auctionResultEmailsEnabled: {
    title: "Auction Results",
    description: "Find out whether your vehicle sold or see the next steps when you win.",
    label: "Email me when my auction ends or I win an auction",
    topic: "auction result",
  },
} satisfies Record<EmailPreference, { title: string; description: string; label: string; topic: string }>;
