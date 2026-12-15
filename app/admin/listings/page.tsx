import { listingTitle } from "@/domain/listing/listing-display";
import type { Metadata } from "next";
import AuctionPhoto from "@/app/components/AuctionPhoto";
import LocalTime from "@/app/components/LocalTime";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getReviewQueue } from "@/server/listing/listing-review";
import { reviewLabel, reviewLabels } from "@/domain/listing/listing-review-rules";
import { isReviewStatus } from "@/domain/listing/listing-codec";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Listing Reviews", robots: { index: false, follow: false } };

export default async function ReviewQueue({ searchParams }: { searchParams: Promise<{ page?: string; review?: string }> }) {
  const query = await searchParams;
  const filter = isReviewStatus(query.review) ? query.review : "PENDING";
  const page = /^\d+$/.test(query.page || "") ? Math.min(10000, Math.max(1, Number(query.page))) : 1;
  const result = await getReviewQueue(page, filter);
  if (!result.ok) {
    if (result.reason === "signed-out") redirect("/signin");
    notFound();
  }

  return <div className="mx-auto max-w-6xl px-4 pb-12 pt-24 sm:px-6 lg:px-8">
    <Link href="/admin" className="text-sm font-bold underline"><span aria-hidden="true">←</span> Administration</Link>
    <h1 className="mt-5 text-3xl font-black">Listing Reviews</h1>
    <p className="mt-3 text-sm text-slate-600">Review upcoming listings before buyers can see them or bidding can open. Oldest submissions appear first.</p>
    <nav aria-label="Review filters" className="mt-6 flex snap-x snap-proximity gap-1 overflow-x-auto overscroll-x-contain sm:gap-2 [scrollbar-width:thin] [&::-webkit-scrollbar]:h-1">
      {Object.entries(reviewLabels).map(([status, label]) => (
        <Link
          key={status}
          href={`/admin/listings?review=${status}`}
          aria-current={filter === status ? "page" : undefined}
          className={`shrink-0 snap-start whitespace-nowrap rounded-full border px-4 py-2 text-sm font-bold focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-sky-600 ${filter === status ? "bg-slate-950 text-white" : "bg-white text-slate-700 hover:border-slate-400 hover:text-slate-950"}`}
        >
          {label}
        </Link>
      ))}
    </nav>
    {result.listings.length ? <ul className="mt-6 divide-y rounded-2xl border border-slate-200 bg-white">
      {result.listings.map((listing) => <li key={listing.id} className="grid grid-cols-[auto_1fr] items-center gap-3 p-4 sm:grid-cols-[auto_1fr_auto] sm:gap-4 sm:p-5">
        <div className="w-20 self-start sm:w-24">
          <AuctionPhoto src={listing.coverImage || listing.images[0]} alt="" sizes="(min-width: 640px) 96px, 80px" className="rounded-lg" />
        </div>
        <div className="contents min-w-0 break-words sm:block">
          <div className="min-w-0">
            <p className="text-xs font-bold text-amber-800">{reviewLabel(listing)}</p>
            <h2 className="mt-1 font-bold">{listingTitle(listing)}</h2>
          </div>
          <div className="col-span-2 min-w-0 text-sm text-slate-600 sm:mt-1">
            <p className="flex gap-1 whitespace-nowrap">
              <span className="truncate" title={listing.user.name || undefined}>{listing.user.name || "Seller"}</span>
              <span className="shrink-0">· Submitted <LocalTime date={listing.createdAt} format="date" /></span>
            </p>
            {listing.reviewNote && <p className="mt-2 whitespace-pre-wrap">{listing.reviewNote}</p>}
          </div>
        </div>
        <Link href={`/admin/listings/${listing.id}`} className="col-span-2 rounded-lg bg-slate-950 px-4 py-2 text-center text-sm font-bold text-white hover:bg-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-950 sm:col-span-1">Review Listing <span aria-hidden="true">→</span></Link>
      </li>)}
    </ul> : <p className="mt-6 text-sm text-slate-600">No listings in this review category.</p>}
    <nav aria-label="Review pages" className="mt-6 flex gap-5 text-sm font-bold">
      {page > 1 && <Link href={`/admin/listings?review=${filter}&page=${page - 1}`} className="underline">Previous Page</Link>}
      {result.hasMore && <Link href={`/admin/listings?review=${filter}&page=${page + 1}`} className="underline">Next Page</Link>}
    </nav>
  </div>;
}
