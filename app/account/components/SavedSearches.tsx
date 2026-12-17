"use client";

import Link from "next/link";
import { FiSearch } from "react-icons/fi";
import useSavedSearches from "@/app/hooks/useSavedSearches";
import { searchLabel, type SavedSearch } from "@/domain/auction/saved-search";
import { savedSearchHref } from "@/domain/auction/auction-inventory";

export default function SavedSearches({ initial }: { initial: SavedSearch[] }) {
  const { searches, busy, error, change } = useSavedSearches(initial);
  return (
    <section id="saved-searches" aria-labelledby="saved-title" className="mb-4 scroll-mt-24 rounded-xl border border-slate-200 bg-white px-5 py-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="saved-title" className="font-bold text-slate-950">Saved Searches</h2>
        <Link className="text-sm font-semibold underline underline-offset-4" href="/#auctions">Browse auctions</Link>
      </div>
      <p className="mt-1 text-sm leading-6 text-slate-600">
        {searches.length ? "We’ll notify you here when new listings match. To get email too, open Email Preferences."
          : "Search the auctions and choose Save Search to hear about new matches, even if there are none today."}
      </p>
      {searches.length > 0 && (
        <ul className="mt-3 max-h-60 overflow-y-auto divide-y divide-slate-100 border-t border-slate-100">
          {searches.map(search => {
            const label = searchLabel(search);
            const href = savedSearchHref(search);
            return (
              <li key={href} className="flex items-center justify-between gap-4 text-sm">
                <Link href={href} prefetch={false} className="flex min-w-0 items-center gap-2 py-3 font-semibold text-slate-950 hover:underline">
                  <FiSearch aria-hidden className="shrink-0 text-slate-500" />
                  <span className="[overflow-wrap:anywhere]">{label}</span>
                </Link>
                <button type="button" disabled={busy} aria-label={`Remove ${label}`} onClick={() => change(search, false)}
                  className="min-h-11 font-semibold text-slate-600 hover:text-rose-700 disabled:opacity-60">Remove</button>
              </li>
            );
          })}
        </ul>
      )}
      {error && <p role="alert" className="mt-2 text-sm text-rose-700">{error}</p>}
    </section>
  );
}
