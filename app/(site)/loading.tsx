import { LoadingStatus } from "@/app/components/Skeleton";
import HomeHero from "./components/HomeHero";
import { FiCheckCircle, FiClock, FiTag, FiZap } from "react-icons/fi";

// Mirrors app/(site)/page.tsx so the homepage doesn't shift when it streams in.
// Static copy renders as-is; only data-driven parts are placeholders.

const inventoryTabs = [
  { label: "Live", icon: FiZap },
  { label: "No Reserve", icon: FiTag },
  { label: "Coming Soon", icon: FiClock },
  { label: "Results", icon: FiCheckCircle },
];

export default function Loading() {
  return (
    <div
      className="bg-stone-50 pb-16 pt-[var(--site-nav-height)]"
      aria-busy="true"
    >
      <LoadingStatus label="Loading auctions" />
      <HomeHero />

      <div className="mx-auto flex max-w-6xl flex-col gap-6 px-4 pt-4 sm:px-6 sm:pt-6 lg:px-8">
        {/* Latest bids */}
        <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
          <h2 className="text-lg font-bold tracking-tight text-slate-950">Latest Bids</h2>
          <ul className="mt-3 grid auto-cols-[min(76%,15rem)] grid-flow-col grid-rows-2 gap-x-4 gap-y-3 overflow-hidden pb-1 lg:grid-flow-row lg:grid-cols-5 lg:grid-rows-none">
            {Array.from({ length: 10 }, (_, index) => (
              <li key={index} className="space-y-2 border-l-2 border-amber-400 py-0.5 pl-3">
                <div className="h-4 w-3/4 motion-safe:animate-pulse rounded bg-slate-200" />
                <div className="h-4 w-full motion-safe:animate-pulse rounded bg-slate-100" />
              </li>
            ))}
          </ul>
        </section>

        {/* Inventory */}
        <section>
          <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
            <div className="flex min-w-0 max-w-full gap-1 overflow-hidden sm:gap-2 xl:shrink-0">
              {inventoryTabs.map(({ label, icon: Icon }, index) => (
                <div
                  key={label}
                  className={`flex min-h-11 shrink-0 grow flex-col-reverse items-center justify-center gap-1 rounded-lg border px-1 py-1.5 text-xs font-semibold sm:grow-0 sm:flex-row sm:rounded-xl sm:py-2.5 sm:gap-2 sm:px-2.5 sm:text-sm md:px-3 ${
                    index === 0
                      ? "border-slate-950 bg-slate-950 text-white shadow-sm"
                      : "border-slate-200 bg-white text-slate-600"
                  }`}
                >
                  <span className="flex items-center gap-1 whitespace-nowrap sm:gap-2">
                    <Icon aria-hidden="true" className={`hidden shrink-0 sm:block ${index === 0 ? "text-amber-500" : ""}`} />
                    {label}
                  </span>
                  <span
                    className={`h-5 w-6 shrink-0 motion-safe:animate-pulse rounded-full ${
                      index === 0 ? "bg-white/15" : "bg-slate-100"
                    }`}
                  />
                </div>
              ))}
            </div>
            <div className="flex w-full flex-col gap-4 sm:flex-row lg:w-auto xl:min-w-0 xl:flex-1">
              <div className="h-[42px] min-w-0 flex-1 rounded-xl border border-slate-200 bg-white lg:w-64" />
              <div className="h-[42px] rounded-xl border border-slate-200 bg-white sm:w-48 sm:shrink-0" />
            </div>
          </div>

          <ul className="grid gap-4 pt-4 sm:grid-cols-2 lg:grid-cols-3">
            {Array.from({ length: 6 }, (_, index) => (
              <li
                key={index}
                className="min-w-0 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm"
              >
                <div className="p-2">
                  <div className="h-6 w-2/3 motion-safe:animate-pulse rounded bg-slate-200" />
                </div>
                <div className="aspect-[16/10] motion-safe:animate-pulse bg-slate-200" />
                <div className="flex min-h-10 items-center justify-between bg-slate-950 px-3 py-2">
                  <div className="h-3 w-16 motion-safe:animate-pulse rounded bg-white/20" />
                  <div className="h-3 w-24 motion-safe:animate-pulse rounded bg-white/20" />
                </div>
                <div className="space-y-2 px-3 py-3">
                  <div className="h-4 w-full motion-safe:animate-pulse rounded bg-slate-100" />
                  <div className="h-4 w-5/6 motion-safe:animate-pulse rounded bg-slate-100" />
                  <div className="mt-2 h-3 w-1/2 motion-safe:animate-pulse rounded bg-slate-100" />
                </div>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}
