import { Bone, Line, LoadingStatus } from "@/app/components/Skeleton";
import { analyticsPeriods } from "@/domain/marketplace-analytics";

// Mirrors app/admin/analytics/page.tsx. The period comes from ?days=, which
// loading.tsx can't read, so no period is highlighted.
export default function Loading() {
  const card = "mt-4 rounded-xl border border-slate-200 bg-white";
  return (
    <div className="mx-auto max-w-5xl px-4 pb-12 pt-24 text-sm text-slate-950 sm:px-6" aria-busy="true">
      <LoadingStatus label="Loading marketplace analytics" />
      <span className="font-bold underline"><span aria-hidden="true">←</span> Administration</span>
      <div className="mt-5 flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-3xl font-black tracking-tight">Marketplace Analytics</h1>
        <div className="flex rounded-lg border border-slate-200 bg-white p-1">
          {analyticsPeriods.map((value) => (
            <span key={value ?? "all"} className="rounded-md px-3 py-2 font-bold">{value ? `${value} days` : "All time"}</span>
          ))}
        </div>
      </div>
      {["Auction Results", "Handoffs", "Seller Submissions"].map((title, index) => (
        <section key={title} className={index ? "mt-9" : "mt-8"}>
          <h2 className="text-xl font-bold">{title}</h2>
          <Line className="mt-1 h-5"><Bone className="h-3 w-72 max-w-full bg-slate-100" /></Line>
          <div className={`${card} grid sm:grid-cols-2`}>
            {(title === "Handoffs" ? [0, 1, 2, 3] : [0, 1]).map((cell) => (
              <div key={cell} className="p-5 sm:p-6">
                <Line><Bone className="h-4 w-32" /></Line>
                <Line className="mt-2 h-10"><Bone className="h-9 w-24" /></Line>
                <Line className="mt-2"><Bone className="h-3 w-40 bg-slate-100" /></Line>
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
