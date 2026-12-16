import { Bone, LoadingStatus } from "@/app/components/Skeleton";

export default function Loading() {
  return (
    <section aria-busy="true" className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm sm:p-6">
      <LoadingStatus label="Loading seller analytics" />
      <h2 className="text-2xl font-bold tracking-tight text-gray-950">Seller Analytics</h2>
      <Bone className="mt-2 h-4 w-52" />
      <Bone className="mt-6 h-40 sm:h-20" />
      <Bone className="mt-4 h-5 w-3/4" />
      {[1, 2, 3].map(row => <Bone key={row} className="mt-6 h-24 bg-gray-100" />)}
    </section>
  );
}
