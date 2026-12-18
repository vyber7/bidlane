import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getAdminOverview } from "@/server/auth/admin";
import { formatAmount } from "@/domain/utils/format";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Administration", robots: { index: false, follow: false } };

export default async function AdminPage() {
  const result = await getAdminOverview();
  if (!result.ok) {
    if (result.reason === "signed-out") redirect("/signin?callbackUrl=%2Fadmin");
    notFound();
  }
  const { overview } = result;

  return (
    <div className="mx-auto max-w-6xl px-4 pb-12 pt-24 sm:px-6 lg:px-8">
      <p className="text-xs font-bold uppercase tracking-[0.18em] text-slate-500">BidLane admin</p>
      <h1 className="mt-2 text-3xl font-black text-slate-950">Administration</h1>
      <p className="mt-3 text-sm text-slate-600">Signed in as {overview.admin.email}.</p>
      <dl className="mt-8 grid gap-4 sm:grid-cols-3">
        {[
          { label: "Accounts", value: overview.users },
          { label: "Listings", value: overview.listings },
          { label: "Live auctions", value: overview.liveAuctions },
        ].map(({ label, value }) => (
          <div key={label} className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
            <dt className="text-sm font-semibold text-slate-500">{label}</dt>
            <dd className="mt-2 text-3xl font-black tabular-nums text-slate-950">{formatAmount(value)}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-8 flex flex-wrap gap-5 text-sm font-bold">
        <Link href="/admin/listings" className="underline">Review listings</Link>
        <Link href="/admin/reports" className="underline">Problem reports</Link>
        <Link href="/admin/sanctions" className="underline">Account sanctions</Link>
        <Link href="/admin/featured" className="underline">Featured auctions</Link>
        <Link href="/admin/analytics" prefetch={false} className="underline">Marketplace analytics</Link>
        <Link href="/account/profile" className="underline">My account</Link>
        <Link href="/#auctions" className="underline">Browse auctions</Link>
      </div>
    </div>
  );
}
