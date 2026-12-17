import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { analyticsPeriods, idleDays, parseAnalyticsPeriod } from "@/domain/marketplace-analytics";
import { completionReminderHours } from "@/domain/listing/transaction-completion";
import { formatAmount, formatCount } from "@/domain/utils/format";
import { getMarketplaceAnalytics } from "@/server/queries/marketplace-analytics";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Marketplace Analytics", robots: { index: false, follow: false } };

const percent = new Intl.NumberFormat("en-US", { style: "percent", maximumFractionDigits: 1 });
const average = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
const card = "mt-4 overflow-hidden rounded-xl border border-slate-200 bg-white";

function completionTime(ms: number | null) {
  if (ms === null) return "Unavailable";
  if (ms < 60_000) return "Under 1 min";
  const minutes = Math.round(ms / 60_000);
  const hours = Math.floor(minutes / 60);
  if (hours < 1) return `${minutes} min`;
  if (hours < 24) return `${hours}h ${minutes % 60}m`;
  const roundedHours = Math.round(minutes / 60);
  return `${Math.floor(roundedHours / 24)}d ${roundedHours % 24}h`;
}

type MetricProps = { label: string; detail: string; className?: string };

function Rate({ rate, ...props }: MetricProps & { rate: number | null }) {
  return <Metric {...props} value={rate === null ? "Unavailable" : percent.format(rate)} />;
}

function Metric({ label, value, detail, className = "" }: MetricProps & { value: string }) {
  return <div className={`p-5 sm:p-6 ${className}`}>
    <dt className="font-bold text-slate-600">{label}</dt>
    <dd className="mt-2 text-4xl font-black tracking-tight">{value}</dd>
    <dd className="mt-2 text-slate-600">{detail}</dd>
  </div>;
}

function Stat({ label, value, className = "" }: { label: string; value: string; className?: string }) {
  return <div className={className}>
    <dt className="text-slate-600">{label}</dt>
    <dd className="text-xl font-bold">{value}</dd>
  </div>;
}

export default async function MarketplaceAnalyticsPage({
  searchParams,
}: { searchParams: Promise<{ days?: string | string[] }> }) {
  const period = parseAnalyticsPeriod((await searchParams).days);
  const result = await getMarketplaceAnalytics(period);
  if (!result.ok) {
    if (result.reason === "signed-out") redirect("/signin?callbackUrl=%2Fadmin%2Fanalytics");
    notFound();
  }
  const { auctions, drafts, handoffs } = result;
  const handoffCount = formatCount(handoffs.total, "handoff");
  const ended = formatCount(auctions.ended, "auction");

  return <div className="mx-auto max-w-5xl px-4 pb-12 pt-24 text-sm tabular-nums text-slate-950 sm:px-6">
    <Link href="/admin" className="font-bold underline"><span aria-hidden="true">←</span> Administration</Link>
    <div className="mt-5 flex flex-wrap items-center justify-between gap-4">
      <h1 className="text-3xl font-black tracking-tight">Marketplace Analytics</h1>
      <nav aria-label="Reporting period" className="flex rounded-lg border border-slate-200 bg-white p-1">
        {analyticsPeriods.map(value => (
          <Link key={value ?? "all"} href={value ? `/admin/analytics?days=${value}` : "/admin/analytics"}
            prefetch={false} aria-current={period === value ? "page" : undefined}
            className="rounded-md px-3 py-2 font-bold hover:bg-slate-100 aria-[current=page]:bg-slate-950 aria-[current=page]:text-white">
            {value ? `${value} days` : "All time"}
          </Link>
        ))}
      </nav>
    </div>

    <section aria-labelledby="results" className="mt-8">
      <h2 id="results" className="text-xl font-bold">Auction Results</h2>
      <p className="mt-1 text-slate-600">Finalized auctions by end date, including those with no bids.</p>
      {auctions.sellThrough === null || auctions.participation === null || auctions.biddersPerAuction === null
        ? <p className={`${card} p-5`}>No finalized auctions in this period.</p>
        : <div className={card}>
          <dl className="grid sm:grid-cols-2">
            <Rate label="Sell-through rate" rate={auctions.sellThrough}
              detail={`${formatAmount(auctions.sold)} of ${ended} sold`} />
            <Rate label="Bidder participation" rate={auctions.participation}
              detail={`${formatAmount(auctions.withBids)} of ${ended} received bids`} />
          </dl>
          <dl className="grid gap-4 border-t border-slate-200 bg-slate-50 px-5 py-4 sm:grid-cols-3 sm:px-6">
            {[
              ["Accepted bids", formatAmount(auctions.bids)],
              ["Unique bidders", formatAmount(auctions.distinctBidders)],
              ["Avg. unique bidders per auction", average.format(auctions.biddersPerAuction)],
            ].map(([label, value]) => <Stat key={label} label={label} value={value}
              className="flex items-baseline justify-between gap-2 sm:block" />)}
          </dl>
        </div>}
    </section>

    <section aria-labelledby="handoffs" className="mt-9">
      <h2 id="handoffs" className="text-xl font-bold">Handoffs</h2>
      <p className="mt-1 max-w-2xl leading-6 text-slate-600">
        Each sold auction with a distinct recorded buyer counts once, by auction end date.
        These figures reflect the current checklist, reports and failure declarations.
      </p>
      <div className={card}>
        <dl className="grid sm:grid-cols-2">
          <Rate label="Handoff completion rate" rate={handoffs.completionRate}
            detail={`${formatAmount(handoffs.completed)} of ${handoffCount} complete`} />
          <Metric label="Median time to completion" value={completionTime(handoffs.medianCompletionMs)}
            detail={`From finalization to the last confirmation · ${formatAmount(handoffs.timed)} of ${formatCount(handoffs.completed, "completed handoff")} timed`} />
          <Rate label="Problem report rate" rate={handoffs.reportRate}
            detail={`${formatAmount(handoffs.reported)} of ${handoffCount} with at least one report`} />
          <Rate label="Handoff failure rate" rate={handoffs.failureRate}
            detail={`${formatAmount(handoffs.failed)} of ${handoffCount} failed`} />
        </dl>
        <div className="border-y border-slate-200 bg-slate-50 px-5 py-4 sm:px-6">
          <h3 className="text-base font-bold">Stalled Handoffs ({formatAmount(handoffs.stalled)})</h3>
          <p className="mt-1 leading-5 text-slate-600">
            Incomplete handoffs with no checklist changes for at least {completionReminderHours} hours.
            Each counts once per step still awaiting confirmation.
          </p>
          <dl className="mt-3 grid gap-2 sm:grid-cols-3 sm:gap-4">
            {handoffs.steps.map(step => <Stat key={step.label} label={step.label} value={formatAmount(step.outstanding)}
              className="flex items-baseline justify-between gap-2 sm:block" />)}
          </dl>
        </div>
        <table className="w-full text-right text-xs sm:text-sm">
          <caption className="sr-only">Handoff failures by category</caption>
          <thead className="bg-slate-50 text-slate-600">
            <tr>
              <th scope="col" className="py-3 pl-3 text-left sm:pl-6">Failure category</th>
              <th scope="col" className="px-2">Count</th>
              <th scope="col" className="pr-3 sm:pr-6">Share of failures</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {handoffs.categories.map(row => <tr key={row.label}>
              <th scope="row" className="py-4 pl-3 text-left sm:pl-6">{row.label}</th>
              <td className="px-2 font-bold">{formatAmount(row.count)}</td>
              <td className="pr-3 sm:pr-6">{row.share === null ? "Unavailable" : percent.format(row.share)}</td>
            </tr>)}
          </tbody>
        </table>
      </div>
    </section>

    <section aria-labelledby="submissions" className="mt-9">
      <h2 id="submissions" className="text-xl font-bold">Seller Submissions</h2>
      <p className="mt-1 max-w-2xl leading-6 text-slate-600">
        Each draft first saved in this period counts once. We count deleted drafts and
        unsubmitted drafts with no saved changes for at least {idleDays} days as abandoned.
        Visits without a saved draft are excluded.
      </p>
      {drafts.abandonmentRate === null
        ? <p className={`${card} p-5`}>No drafts started in this period.</p>
        : <div className={card}>
          <dl className="grid grid-cols-2 items-end sm:grid-cols-[2fr_1fr_1fr]">
            <Rate label="Abandonment rate" rate={drafts.abandonmentRate} className="col-span-2 sm:col-span-1"
              detail={`${formatAmount(drafts.abandoned)} of ${formatCount(drafts.started, "draft")} abandoned`} />
            <Stat label="Submitted" value={formatAmount(drafts.submitted)} className="px-5 pb-5 sm:p-6" />
            <Stat label="In progress" value={formatAmount(drafts.inProgress)} className="px-5 pb-5 sm:p-6" />
          </dl>
          {drafts.abandoned > 0 && <>
            <table className="w-full text-right text-xs sm:text-sm">
              <caption className="border-t border-slate-200 p-5 text-left text-base font-bold sm:px-6">
                Where Sellers Stopped
              </caption>
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th scope="col" className="py-3 pl-3 text-left sm:pl-6">Last saved step</th>
                  <th scope="col" className="px-1">Idle</th>
                  <th scope="col" className="px-1">Deleted</th>
                  <th scope="col" className="px-1">Total</th>
                  <th scope="col" className="w-1/4 pr-3 sm:pr-6">Share</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {drafts.steps.map(row => <tr key={row.label}>
                  <th scope="row" className="py-4 pl-3 text-left sm:pl-6">{row.label}</th>
                  <td className="px-1">{formatAmount(row.idle)}</td>
                  <td className="px-1">{formatAmount(row.deleted)}</td>
                  <td className="px-1 font-bold">{formatAmount(row.abandoned)}</td>
                  <td className="pr-3 sm:pr-6">
                    <div className="flex items-center justify-end gap-2">
                      <div aria-hidden="true" className="hidden h-2 flex-1 overflow-hidden rounded-full bg-slate-100 sm:block">
                        <div className="h-full bg-amber-500" style={{ width: `${(row.share ?? 0) * 100}%` }} />
                      </div>
                      <span className="w-14">{percent.format(row.share ?? 0)}</span>
                    </div>
                  </td>
                </tr>)}
              </tbody>
            </table>
            <p className="border-t border-slate-200 px-5 py-4 text-xs leading-5 text-slate-600 sm:px-6">
              Share is each step’s percentage of abandoned drafts. Drafts deleted before step tracking
              began have no saved step and appear as Unknown.
            </p>
          </>}
        </div>}
    </section>
  </div>;
}
