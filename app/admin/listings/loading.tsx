import { Bone, Line, LoadingStatus } from "@/app/components/Skeleton";
import { reviewLabels } from "@/domain/listing/listing-review-rules";

// Mirrors app/admin/listings/page.tsx. The active filter comes from ?review=,
// which loading.tsx can't read, so no filter is highlighted.
export default function Loading() {
  return (
    <div className="mx-auto max-w-6xl px-4 pb-12 pt-24 sm:px-6 lg:px-8" aria-busy="true">
      <LoadingStatus label="Loading listing reviews" />
      <span className="text-sm font-bold underline"><span aria-hidden="true">←</span> Administration</span>
      <h1 className="mt-5 text-3xl font-black">Listing Reviews</h1>
      <p className="mt-3 text-sm text-slate-600">Review upcoming listings before buyers can see them or bidding can open. Oldest submissions appear first.</p>
      <div className="mt-6 flex snap-x snap-proximity gap-1 overflow-x-auto overscroll-x-contain sm:gap-2 [scrollbar-width:thin] [&::-webkit-scrollbar]:h-1">
        {Object.values(reviewLabels).map((label) => (
          <span key={label} className="shrink-0 snap-start whitespace-nowrap rounded-full border bg-white px-4 py-2 text-sm font-bold text-slate-700">{label}</span>
        ))}
      </div>
      <ul className="mt-6 divide-y rounded-2xl border border-slate-200 bg-white">
        {Array.from({ length: 4 }, (_, index) => (
          <li key={index} className="grid grid-cols-[auto_1fr] items-center gap-3 p-4 sm:grid-cols-[auto_1fr_auto] sm:gap-4 sm:p-5">
            <Bone className="aspect-auction w-20 self-start rounded-lg sm:w-24" />
            <div className="contents min-w-0 sm:block">
              <div className="min-w-0">
                <Line className="h-4"><Bone className="h-3 w-24 bg-amber-100" /></Line>
                <Line className="mt-1 h-6"><Bone className="h-4 w-48" /></Line>
              </div>
              <Line className="col-span-2 h-5 sm:mt-1"><Bone className="h-4 w-56 max-w-full bg-slate-100" /></Line>
            </div>
            <span className="col-span-2 rounded-lg bg-slate-950 px-4 py-2 text-center text-sm font-bold text-white sm:col-span-1">Review Listing <span aria-hidden="true">→</span></span>
          </li>
        ))}
      </ul>
    </div>
  );
}
