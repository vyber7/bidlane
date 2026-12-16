"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { FiArrowUpRight, FiBarChart2, FiRefreshCw } from "react-icons/fi";
import AuctionPhoto from "@/app/components/AuctionPhoto";
import { analyticsTotals, engagementRate, type ListingAnalytics } from "@/domain/account/seller-analytics";
import { formatAmount, formatCount, formatPrice } from "@/domain/utils/format";

const metrics = [
  { key: "views", label: "Views", description: "Each listing starts with one view. We count each signed-in account once per listing." },
  { key: "watchers", label: "Watchers", description: "Accounts currently watching each listing. People can watch from the auction feed without opening the listing." },
  { key: "bids", label: "Bids", description: "All accepted bids, including repeat bids from the same bidder." },
  { key: "bidders", label: "Bidders", description: "Accounts that placed a bid, counted once per auction." },
  { key: "comments", label: "Comments", description: "All comments on your listings, including your replies." },
  { key: "engagement", label: "Engagement", description: "The share of signed-in viewers who currently watch, have bid or have commented. Each viewer counts once per listing. Your own activity is excluded." },
] as const;

type Metric = typeof metrics[number];
type Counts = ReturnType<typeof analyticsTotals>;
const percent = new Intl.NumberFormat("en-US", { style: "percent", maximumFractionDigits: 1 });
const groups = { live: "Live", upcoming: "Upcoming", results: "Ended" };

function value(counts: Counts, metric: Metric) {
  return metric.key === "engagement" ? engagementRate(counts) : counts[metric.key];
}

function formatted(counts: Counts, metric: Metric) {
  const amount = value(counts, metric);
  if (amount === null) return <span aria-label="No viewers yet">—</span>;
  return metric.key === "engagement" ? percent.format(amount) : formatAmount(amount);
}

export default function SellerAnalytics({ listings }: { listings: ListingAnalytics[] }) {
  const [metric, setMetric] = useState<Metric>(metrics[0]);
  const [group, setGroup] = useState("all");
  const router = useRouter();
  const [refreshing, startRefresh] = useTransition();
  const visible = listings.filter(row => group === "all" || row.group === group);
  const totals = analyticsTotals(visible);
  visible.sort((a, b) => (value(b, metric) ?? -1) - (value(a, metric) ?? -1));
  const comparing = visible.length > 1;
  const scale = metric.key === "engagement" ? 1 : visible[0]?.[metric.key];

  return (
    <section aria-labelledby="analytics-title" className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-4 p-5 sm:p-6">
        <div>
          <h2 id="analytics-title" className="text-2xl font-bold tracking-tight text-gray-950">Seller Analytics</h2>
          {visible.length > 0 && (
            <p className="mt-1 text-sm text-gray-600">
              {comparing ? "Select a metric to rank your listings." : "Select a metric to see how it’s counted."}
            </p>
          )}
        </div>
        {listings.length > 0 && (
          <div className="flex items-center gap-2">
            <select
              aria-label="Filter listings by status"
              value={group}
              onChange={event => setGroup(event.target.value)}
              className="form-select rounded-lg border-gray-300 py-2 pl-3 pr-9 text-sm font-semibold text-gray-900 focus:border-gray-950 focus:ring-gray-950"
            >
              <option value="all">All listings</option>
              {Object.entries(groups).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
            <button
              type="button"
              onClick={() => startRefresh(() => router.refresh())}
              disabled={refreshing}
              aria-label={refreshing ? "Refreshing analytics" : "Refresh analytics"}
              title="Refresh analytics"
              className="rounded-lg border border-gray-300 p-2.5 text-gray-700 hover:bg-gray-100 disabled:opacity-60"
            >
              <FiRefreshCw aria-hidden="true" className={refreshing ? "motion-safe:animate-spin" : ""} />
            </button>
          </div>
        )}
      </div>

      {!visible.length ? (
        <div className="border-t border-gray-200 px-5 py-14 text-center">
          <FiBarChart2 aria-hidden="true" className="mx-auto mb-3 text-3xl text-gray-500" />
          {listings.length ? (
            <>
              <h3 className="font-bold">No Listings Match This Filter</h3>
              <button type="button" className="mt-3 text-sm font-bold underline" onClick={() => setGroup("all")}>Show All Listings</button>
            </>
          ) : (
            <>
              <h3 className="font-bold">No Listings Yet</h3>
              <p className="mt-1 text-sm text-gray-600">Submit a vehicle to start tracking views, watchers and bids.</p>
              <Link href="/submit-listing" className="mt-5 inline-flex rounded-lg bg-gray-950 px-4 py-2.5 text-sm font-bold text-white hover:bg-gray-800">Sell a Vehicle</Link>
            </>
          )}
        </div>
      ) : (
        <>
          <div role="group" aria-label="Rank listings by metric" className="grid grid-cols-3 gap-px border-y border-gray-200 bg-gray-200 sm:grid-cols-6">
            {metrics.map(item => (
              <button
                key={item.key}
                type="button"
                aria-pressed={metric === item}
                onClick={() => setMetric(item)}
                className="bg-gray-50 px-1 py-4 text-gray-600 hover:bg-gray-100 focus-visible:-outline-offset-4 aria-pressed:bg-gray-950 aria-pressed:text-white aria-pressed:focus-visible:outline-white"
              >
                <span className="block text-xs font-semibold">{item.label}</span>{" "}
                <span className="mt-1 block break-words text-xl font-bold tabular-nums tracking-tight sm:text-2xl">{formatted(totals, item)}</span>
              </button>
            ))}
          </div>
          <div className="border-b border-gray-200 bg-gray-50 px-5 py-3 text-sm text-gray-600 sm:px-6" aria-live="polite">
            {metric.description}
            {metric.key === "engagement" && " A dash means no eligible viewers yet."}
          </div>
          <div className="flex items-baseline justify-between gap-2 px-5 pt-5 sm:px-6">
            <h3 className="font-bold text-gray-950" aria-live="polite">
              {comparing ? `Ranked by ${metric.label}` : "Listing Performance"}
            </h3>
            <p className="text-xs text-gray-600">{formatCount(visible.length, "listing")}</p>
          </div>
          <ol className="divide-y divide-gray-200">
            {visible.map(row => <ListingRow key={row.id} row={row} metric={metric} scale={comparing ? scale : 0} />)}
          </ol>
        </>
      )}
    </section>
  );
}

function ListingRow({ row, metric, scale }: { row: ListingAnalytics; metric: Metric; scale: number }) {
  const amount = value(row, metric);
  return (
    <li className="px-5 py-5 sm:px-6">
      <div className="flex items-center gap-3 sm:gap-4">
        <Link href={`/listing/${row.id}`} className="group flex min-w-0 flex-1 items-center gap-3 sm:gap-4">
          <div className="w-16 shrink-0 overflow-hidden rounded-md bg-gray-100 sm:w-24">
            <AuctionPhoto src={row.coverImage} alt="" sizes="(min-width: 640px) 96px, 64px" />
          </div>
          <div className="min-w-0">
            <h4 className="break-words text-sm font-bold text-gray-950 group-hover:underline sm:text-base">
              {row.title} <FiArrowUpRight aria-hidden="true" className="inline text-gray-500" />
            </h4>
            <p className="mt-1 text-xs text-gray-600">
              {row.review ?? groups[row.group]}
              {row.price.amount !== null && ` · ${row.price.label} ${formatPrice(row.price.amount)}`}
            </p>
          </div>
        </Link>
        <div className="text-right tabular-nums">
          <p className="text-lg font-bold text-gray-950 sm:text-xl">{formatted(row, metric)}</p>
          <p className="text-xs text-gray-500">
            {metric.key === "engagement" && row.viewers
              ? `${formatAmount(row.engaged)} of ${formatAmount(row.viewers)}`
              : metric.label}
          </p>
        </div>
      </div>
      {scale > 0 && (
        <div aria-hidden="true" className="mt-3 h-1.5 overflow-hidden rounded-full bg-gray-100">
          <div className="h-full rounded-full bg-emerald-600" style={{ width: `${100 * (amount ?? 0) / scale}%` }} />
        </div>
      )}
      <dl className="mt-3 grid grid-cols-3 gap-x-2 gap-y-2 text-xs text-gray-600 min-[360px]:flex min-[360px]:flex-wrap min-[360px]:justify-between sm:text-sm">
        {metrics.filter(item => item !== metric).map(item => (
          <div key={item.key} className="sm:flex sm:gap-1">
            <dt>{item.label}</dt>
            <dd className="font-semibold tabular-nums text-gray-950">{formatted(row, item)}</dd>
          </div>
        ))}
      </dl>
    </li>
  );
}
