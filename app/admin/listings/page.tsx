import type { Metadata } from "next";
import LocalTime from "@/app/components/LocalTime";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getReviewQueue } from "@/server/listing/listing-review";
import { reviewLabel, reviewLabels } from "@/domain/listing/listing-review-rules";
import { isReviewStatus } from "@/domain/listing/listing-codec";
import { ApiRequestError } from "@/server/platform/api-request";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Listing Reviews", robots: { index: false, follow: false } };

export default async function ReviewQueue({ searchParams }: { searchParams: Promise<{ page?: string; review?: string }> }) {
  const query = await searchParams;
  const filter = isReviewStatus(query.review) ? query.review : "PENDING";
  const page = /^\d+$/.test(query.page || "") ? Math.min(10000, Math.max(1, Number(query.page))) : 1;
  const result = await getReviewQueue(page, filter).catch((error: unknown) => {
    if (error instanceof ApiRequestError) {
      if (error.status === 401) redirect("/signin");
      if (error.status === 403) notFound();
    }
    throw error;
  });

  return <div className="mx-auto max-w-6xl px-4 pb-12 pt-24 sm:px-6 lg:px-8">
    <Link href="/admin" className="text-sm font-bold underline"><span aria-hidden="true">←</span> Administration</Link>
    <h1 className="mt-5 text-3xl font-black">Listing Reviews</h1>
    <p className="mt-3 text-sm text-slate-600">Review upcoming listings before buyers can see them or bidding can open. Oldest submissions appear first.</p>
    <nav aria-label="Review filters" className="mt-6 flex flex-wrap gap-2">{Object.entries(reviewLabels).map(([status, label]) => <Link key={status} href={`/admin/listings?review=${status}`} aria-current={filter === status ? "page" : undefined} className={`rounded-full border px-4 py-2 text-sm font-bold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-950 ${filter === status ? "bg-slate-950 text-white" : "bg-white text-slate-700 hover:border-slate-400 hover:text-slate-950"}`}>{label}</Link>)}</nav>
    {result.listings.length ? <ul className="mt-6 divide-y rounded-2xl border border-slate-200 bg-white">
      {result.listings.map((listing) => <li key={listing.id} className="flex flex-wrap items-center justify-between gap-4 p-5">
        <div><p className="text-xs font-bold text-amber-800">{reviewLabel(listing)}</p><h2 className="mt-1 font-bold">{listing.year} {listing.make} {listing.model}</h2><p className="mt-1 text-sm text-slate-600">{listing.user.name || "Seller"} · Submitted <LocalTime date={listing.createdAt} format="date" /></p>{listing.reviewNote && <p className="mt-2 whitespace-pre-wrap break-words text-sm text-slate-600">{listing.reviewNote}</p>}</div>
        <Link href={`/admin/listings/${listing.id}`} className="rounded-lg bg-slate-950 px-4 py-2 text-sm font-bold text-white hover:bg-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-950">Review Listing <span aria-hidden="true">→</span></Link>
      </li>)}
    </ul> : <p className="mt-6 text-sm text-slate-600">No listings in this review category.</p>}
    <nav aria-label="Review pages" className="mt-6 flex gap-5 text-sm font-bold">
      {page > 1 && <Link href={`/admin/listings?review=${filter}&page=${page - 1}`} className="underline">Previous Page</Link>}
      {result.hasMore && <Link href={`/admin/listings?review=${filter}&page=${page + 1}`} className="underline">Next Page</Link>}
    </nav>
  </div>;
}
