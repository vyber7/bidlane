"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { FiRefreshCw } from "react-icons/fi";
import { api, getApiErrorMessage } from "@/app/hooks/api-client";
import type { Relisting } from "@/domain/schemas/listing-draft";
import { draftEditorPath } from "@/domain/listing/draft-location";

const action = "inline-flex items-center gap-2 rounded-lg bg-amber-400 px-4 py-2 text-sm font-bold text-slate-950 hover:bg-amber-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-950 disabled:opacity-60";

export default function RelistVehicle({ listingId, existing }: { listingId: string; existing: Relisting | null }) {
  const router = useRouter();
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState("");

  if (existing?.publishedListingId) {
    return <Link className={action} href={`/listing/${existing.publishedListingId}`}>View New Listing</Link>;
  }
  if (existing) {
    return <Link className={action} href={draftEditorPath({ draftId: existing.draftId, mediaSkipped: false })}>Resume Relisting</Link>;
  }

  async function openDraft() {
    setOpening(true);
    setError("");
    try {
      const { data } = await api.post<Relisting & { mediaSkipped: boolean }>(`/api/listing/${listingId}/relist`, {});
      router.push(data.publishedListingId
        ? `/listing/${data.publishedListingId}`
        : draftEditorPath({ draftId: data.draftId, mediaSkipped: data.mediaSkipped }));
    } catch (failure) {
      setError(getApiErrorMessage(failure, "Could not open your draft. Please try again."));
    } finally {
      setOpening(false);
    }
  }

  return (
    <div>
      <button type="button" onClick={openDraft} className={action} disabled={opening}>
        <FiRefreshCw aria-hidden="true" className={opening ? "motion-safe:animate-spin" : undefined} />
        {opening ? "Opening Draft…" : "Relist Vehicle"}
      </button>
      {error && <p role="alert" className="mt-2 text-sm text-rose-700">{error}</p>}
    </div>
  );
}
