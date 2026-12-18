import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import LocalTime from "@/app/components/LocalTime";
import { failureCategories } from "@/domain/listing/handoff-failure";
import { problemCategories, reportStatuses } from "@/domain/listing/problem-report";
import { getReportQueue } from "@/server/listing/problem-reports";
import ReportActions from "./ReportActions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Problem Reports", robots: { index: false, follow: false } };

function Contact({ label, user }: { label: string; user: { name: string | null; email: string | null } }) {
  return <div className="min-w-0">
    <dt className="text-xs font-bold text-slate-600">{label}</dt>
    <dd className="mt-1 break-words">{user.name} {user.email
      ? <a className="underline" href={`mailto:${user.email}`}>{user.email}</a>
      : "Email unavailable"}</dd>
  </div>;
}

export default async function ReportQueue({ searchParams }: { searchParams: Promise<{ page?: string; status?: string; report?: string }> }) {
  const query = await searchParams;
  const resolved = query.status === "resolved";
  const page = /^\d+$/.test(query.page ?? "") ? Math.min(10000, Math.max(1, Number(query.page))) : 1;
  const result = await getReportQueue(page, resolved, resolved && typeof query.report === "string" ? query.report : undefined);
  if (!result.ok) {
    if (result.reason === "signed-out") redirect("/signin?callbackUrl=%2Fadmin%2Freports");
    notFound();
  }
  const href = (page: number) => `/admin/reports?status=${resolved ? "resolved" : "active"}&page=${page}`;

  return <div className="mx-auto max-w-4xl px-4 pb-12 pt-24 text-sm text-slate-950 sm:px-6">
    <Link href="/admin" className="font-bold underline">← Administration</Link>
    <h1 className="mt-5 text-3xl font-black">Problem Reports</h1>
    <p className="mt-3 text-slate-600">Review private reports from winning buyers and sellers. {resolved ? "Latest resolutions first." : "Oldest reports first."}</p>
    <nav aria-label="Report filters" className="mt-6 flex gap-2">
      {["Active", "Resolved"].map(label => {
        const selected = resolved === (label === "Resolved");
        return <Link key={label} href={`/admin/reports?status=${label.toLowerCase()}`} aria-current={selected ? "page" : undefined}
          className={`rounded-full border px-4 py-2 font-bold ${selected ? "bg-slate-950 text-white" : "bg-white hover:border-slate-400"}`}>{label}</Link>;
      })}
    </nav>
    {result.reports.length ? <ul className="mt-6 divide-y divide-slate-200 rounded-2xl border border-slate-200 bg-white">
      {result.reports.map(report => <li key={report.id} className="min-w-0 break-words p-4 sm:p-6">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-lg font-bold"><Link className="hover:underline" href={`/listing/${report.listingId}`}>{report.vehicle} ↗</Link></h2>
          <span className="text-xs text-slate-600">{report.handoffFailed && <><strong className="text-rose-800">Failed handoff</strong> · </>}<strong className={resolved ? "text-emerald-800" : "text-amber-800"}>{reportStatuses[report.status]}</strong> · <LocalTime date={report.createdAt} /></span>
        </div>
        <p className="mt-3 font-bold">{problemCategories[report.category]}</p>
        <p className="mt-1 max-w-prose whitespace-pre-wrap leading-6">{report.description}</p>
        <dl className="my-4 grid gap-3 bg-slate-50 p-3 sm:grid-cols-2">
          <Contact label={report.role === "buyer" ? "Buyer · Reporter" : "Seller · Reporter"} user={report.reporter} />
          <Contact label={report.role === "buyer" ? "Seller" : "Buyer"} user={report.counterparty} />
        </dl>
        {!!report.history.length && <ol aria-label="Report history" className="space-y-3 border-l-2 border-slate-200 pl-4">
          {report.history.map((event, index) => <li key={index}>
            <p className="text-xs text-slate-600"><strong>{event.action === "review" ? "Review started" : event.action === "note" ? "Internal note" : event.failure ? "Resolution shared with reporter · Failed handoff declared" : "Resolution shared with reporter"}</strong> · {event.admin} · <LocalTime date={event.at} /></p>
            <p className="mt-1 whitespace-pre-wrap">{event.action === "resolve" ? report.resolution : event.note}</p>
            {event.failure && <div className="mt-2 rounded-lg bg-rose-50 p-3">
              <p className="text-xs font-bold text-rose-900">Failure reason · Admins only</p>
              <p className="mt-1 font-bold">{failureCategories[event.failure.category]}</p>
              <p className="mt-1 whitespace-pre-wrap">{event.failure.explanation}</p>
            </div>}
          </li>)}
        </ol>}
        {resolved && <Link prefetch={false} className="mt-4 inline-block font-bold underline" href={`/admin/sanctions?report=${report.id}`}>Restrict Account</Link>}
        {!resolved && <ReportActions key={report.history.length} id={report.id} revision={report.history.length}
          vehicle={report.vehicle} canDeclare={!report.handoffFailed} />}
      </li>)}
    </ul> : <p className="mt-6 text-slate-600">No {resolved ? "resolved" : "active"} reports on this page.</p>}
    <nav aria-label="Report pages" className="mt-6 flex gap-5 font-bold">
      {page > 1 && <Link href={href(page - 1)} className="underline">Previous Page</Link>}
      {result.hasMore && <Link href={href(page + 1)} className="underline">Next Page</Link>}
    </nav>
  </div>;
}
