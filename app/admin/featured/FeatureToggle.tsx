"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { api, getApiErrorMessage } from "@/app/hooks/api-client";

export default function FeatureToggle({ id, title, isFeatured }: {
  id: string;
  title: string;
  isFeatured: boolean;
}) {
  const router = useRouter();
  const [saving, startTransition] = useTransition();
  const [error, setError] = useState("");

  function toggle() {
    setError("");
    startTransition(async () => {
      try {
        await api.patch(`/api/admin/listings/${id}/featured`, { isFeatured: !isFeatured });
        // Refresh the switch and the homepage selection together from the same inventory.
        startTransition(() => router.refresh());
      } catch (error) {
        setError(getApiErrorMessage(error, "Could not save the featured setting. Please try again."));
      }
    });
  }

  return (
    <>
      <button
        type="button"
        role="switch"
        aria-label={`Feature ${title}`}
        aria-checked={isFeatured}
        disabled={saving}
        onClick={toggle}
        className="group flex min-h-11 items-center gap-2 rounded-md text-sm font-bold focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-slate-950 disabled:cursor-wait disabled:opacity-60"
      >
        <span className="hidden sm:inline">{saving ? "Saving…" : "Feature"}</span>
        <span className="flex h-6 w-11 items-center rounded-full bg-slate-500 p-1 group-aria-checked:bg-amber-400">
          <span className="size-4 rounded-full bg-white group-aria-checked:translate-x-5 group-aria-checked:bg-slate-950 motion-safe:transition-transform" />
        </span>
      </button>
      {error && <p role="alert" className="col-span-full text-sm text-rose-700">{error}</p>}
    </>
  );
}
