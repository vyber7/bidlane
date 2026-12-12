import type { Bid } from "@/domain/types/database";

export type CurrentUser = {
  id: string;
  name: string | null;
  email: string | null;
  image: string | null;
  createdAt: Date;
  hasPassword: boolean;
  emailVerified?: Date | null;
  role?: "USER" | "ADMIN" | null;
};

export type FullUserType = {
  name?: string | null;
  email?: string | null;
  image?: string | null;
};

export type CommentWithAuthor = {
  id: string;
  body: string | null;
  image: string | null;
  listingId: string;
  createdAt: Date | string;
  user: { name: string | null } | null;
};

/** A recent bid on a public Listing, as the homepage shows it. */
export type RecentBid = {
  id: string;
  amount: number;
  bidderName: string | null;
  listingId: string;
  auctionTitle: string;
  coverImage: string | null;
};

export type BidWithAuthor = Omit<Bid, "createdAt"> & {
  createdAt: Date | string;
  user: { name: string | null };
};
