"use client";

import Link from "next/link";
import { useEffect } from "react";
import { useRouter } from "next/navigation";
import type { Restriction } from "@/domain/schemas/sanction";
import LocalTime from "./LocalTime";

export default function RestrictionNotice({ restriction }: { restriction: Restriction }) {
  const router = useRouter();
  const { scope, id, end, message, cancelled } = restriction;
  useEffect(() => {
    if (!end) return;
    let timer: ReturnType<typeof setTimeout>;
    function refresh() {
      const remaining = Date.parse(end!) - Date.now();
      if (remaining <= 0) router.refresh();
      else timer = setTimeout(refresh, Math.min(remaining, 2147483647));
    }
    refresh();
    return () => clearTimeout(timer);
  }, [end, router]);
  return (
    <section className="my-4 space-y-2 break-words rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-slate-900">
      <h3 className="font-bold">{scope === "selling" ? "Selling Restricted" : "Bidding Restricted"}</h3>
      <p>
        {scope === "selling"
          ? "You can save drafts, but cannot submit listings or start or schedule auctions."
          : "You cannot place new bids. Your existing bids still count."}{" "}
        {end ? (
          <>
            Restriction ends <LocalTime date={end} />.
          </>
        ) : (
          "This restriction remains until lifted."
        )}
      </p>
      <p className="whitespace-pre-wrap">{message}</p>
      {cancelled.length > 0 && (
        <p>Cancelled starts · {cancelled.join(", ")}. Choose new times when you can sell again.</p>
      )}
      <p>
        Reference {id} ·{" "}
        <Link className="font-bold underline" href={`/contact#decision-${id}`}>
          Request Review
        </Link>
      </p>
    </section>
  );
}
