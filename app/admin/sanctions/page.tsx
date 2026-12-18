import Link from "next/link";
import { notFound } from "next/navigation";
import LocalTime from "@/app/components/LocalTime";
import { getSanctions } from "@/server/queries/sanctions";
import DecisionForm from "./DecisionForm";
export const metadata = { title: "Account Sanctions", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function Sanctions({
  searchParams,
}: {
  searchParams: Promise<{ page?: string; report?: string }>;
}) {
  const { page: raw, report } = await searchParams;
  const page = raw && /^[1-9]\d{0,4}$/.test(raw) ? Number(raw) : 1;
  if (report && typeof report !== "string") notFound();
  const data = await getSanctions(page, report);
  if (!data) notFound();
  return (
    <main className="mx-auto max-w-4xl space-y-5 break-words px-4 pb-12 pt-24 text-sm text-slate-950">
      <Link href="/admin" className="font-bold underline">
        ← Administration
      </Link>
      <h1 className="text-3xl font-black">Account Sanctions</h1>
      <Link href="/admin/reports?status=resolved" className="inline-block underline">
        Review resolved reports
      </Link>
      {report && data.accounts && (
        <>
          <h2 className="text-lg font-bold">Restrict Account</h2>
          <p>Report {report} · Existing bids and open auctions stand. Each decision affects one activity.</p>
          {data.accounts.map((account) => (
            <section key={report + account.id + JSON.stringify(account.revisions)} className="rounded-xl border bg-white p-5">
              <h3 className="font-bold capitalize">
                {account.role} · {account.name}
              </h3>
              <p>{account.id}</p>
              <DecisionForm report={report} account={account} />
            </section>
          ))}
        </>
      )}
      <h2 className="text-lg font-bold">Decision History</h2>
      {!data.rows.length && <p>No decisions on this page.</p>}
      {data.rows.map((row) => {
        const id = row._id;
        const active = !row.lift && (!row.end || row.end > new Date());
        return (
          <article key={id} className="space-y-2 rounded-xl border bg-white p-5">
            <h3 className="font-bold capitalize">
              {row.scope} · {active ? "Active" : row.lift ? "Lifted" : "Expired"} · {row.role} {row.target}
            </h3>
            <p>
              Reference {id} ·{" "}
              <Link className="underline" href={`/admin/reports?status=resolved&report=${row.report}`}>
                Source report {row.report}
              </Link>
            </p>
            <p>
              Administrator {row.admin} · <LocalTime date={row.at} /> ·{" "}
              {row.end ? (
                <>
                  Until <LocalTime date={row.end} />
                </>
              ) : (
                "Until lifted"
              )}
            </p>
            <p>Private grounds · {row.grounds}</p>
            <p>Participant message · {row.message}</p>
            {row.cancelled.length > 0 && <p>Cancelled starts · {row.cancelled.join(", ")}</p>}
            {row.lift && (
              <p>
                Lifted by {row.lift.admin} · <LocalTime date={row.lift.at} /> · {row.lift.grounds}
              </p>
            )}
            {active && <DecisionForm decision={id} target={row.target} scope={row.scope} />}
          </article>
        );
      })}
      <nav className="flex gap-5 underline">
        {page > 1 && <Link href={`?page=${page - 1}`}>Previous Page</Link>}
        {data.more && <Link href={`?page=${page + 1}`}>Next Page</Link>}
      </nav>
    </main>
  );
}
