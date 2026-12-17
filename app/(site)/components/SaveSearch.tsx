"use client";

import Link from "next/link";
import { FiBell, FiCheck } from "react-icons/fi";
import useSavedSearches from "@/app/hooks/useSavedSearches";
import { cleanQuery, sameSearch, searchLengthLimit, type SavedSearch } from "@/domain/auction/saved-search";
import { updateInventoryParams, type InventoryTab } from "@/domain/auction/auction-inventory";

const manage = <Link href="/account/notifications#saved-searches" className="shrink-0 font-semibold text-slate-700 underline underline-offset-4 hover:text-slate-950">Saved searches</Link>;
const button = "inline-flex min-h-10 shrink-0 items-center justify-center gap-2 rounded-lg px-3 font-bold text-slate-950 focus-visible:outline-sky-700";

export default function SaveSearch({ query, tab, signedIn, initial }: {
  query: string;
  tab: InventoryTab;
  signedIn: boolean;
  initial: SavedSearch[];
}) {
  const { searches, busy, error, change } = useSavedSearches(initial);
  const search = { query: cleanQuery(query), noReserve: tab === "NO_RESERVE" };
  if (!search.query && !search.noReserve) {
    return searches.length ? <div className="mt-3 text-right text-sm">{manage}</div> : null;
  }
  const saved = searches.some(entry => sameSearch(entry, search));
  const tooLong = search.query.length > searchLengthLimit;
  const params = updateInventoryParams(new URLSearchParams(), { q: search.query, status: tab });
  const callback = encodeURIComponent(`/?${params}#auctions`);
  const scope = search.noReserve ? "new no-reserve listings" : "new listings";

  return (
    <div className="mt-3 text-sm">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        {signedIn ? (
          <button
            type="button"
            aria-pressed={saved}
            disabled={busy || tooLong}
            onClick={() => change(search, !saved)}
            className={`${button} disabled:opacity-60 ${saved ? "border border-slate-300 bg-white hover:bg-slate-100" : "bg-amber-400 hover:bg-amber-300"}`}
          >
            {saved ? <FiCheck aria-hidden /> : <FiBell aria-hidden />}
            {busy ? "Updating…" : saved ? "Remove Search" : "Save Search"}
          </button>
        ) : (
          <Link className={`${button} bg-amber-400 hover:bg-amber-300`} href={`/signin?callbackUrl=${callback}`}>
            <FiBell aria-hidden /> Sign In to Save Search
          </Link>
        )}
        <p className="min-w-0 flex-[1_1_16rem] text-slate-600">
          {tooLong ? `Shorten your search to ${searchLengthLimit} characters to save it.`
            : saved ? `Search saved. We’ll notify you on BidLane when ${scope} match.`
            : `Get notified when ${scope} match your search.`}
        </p>
        {signedIn && manage}
      </div>
      {error && <p role="alert" className="mt-2 text-rose-700">{error}</p>}
    </div>
  );
}
