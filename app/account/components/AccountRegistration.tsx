"use client";

import { useEffect, useRef, useState } from "react";
import { FiCheck } from "react-icons/fi";
import { api, getApiErrorMessage } from "@/app/hooks/api-client";
import { agreements, contactSteps, type ContactStep, type RegistrationProgress } from "@/domain/account/marketplace-registration";
import type { RegistrationRequest } from "@/domain/schemas/marketplace-registration";
import { isListingId } from "@/domain/schemas/common";
import { useSavedReturn } from "./useSavedReturn";
import EmailVerification from "./EmailVerification";

const primary = "rounded-lg bg-slate-950 px-4 py-3 font-bold text-white hover:bg-slate-800 disabled:opacity-50 focus-visible:outline-offset-4";
const secondary = "py-2 font-semibold underline underline-offset-4 disabled:opacity-50";
const stepLabels: Record<ContactStep, { pending: string; done: string }> = {
  "legal-name": { pending: "Provide legal name", done: "Legal name provided" },
  email: { pending: "Verify email", done: "Email verified" },
  phone: { pending: "Verify phone", done: "Phone verified" },
};
const field = "mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-base font-normal focus:border-amber-500 focus:ring-amber-500";

export default function AccountRegistration({ emailVerified: accountEmailVerified, initial, listingId, userId }: {
  userId: string;
  emailVerified: boolean;
  initial: RegistrationProgress;
  listingId?: string;
}) {
  // Remember only the Listing a buyer came from, never a destination URL.
  const origin = useSavedReturn("bidder-registration:" + userId, listingId, isListingId);
  const [confirmed, setConfirmed] = useState(false);
  const emailVerified = accountEmailVerified || confirmed;
  const [progress, setProgress] = useState(initial);
  const [editingDetails, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const sellerHeading = useRef<HTMLHeadingElement>(null);
  const bidderHeading = useRef<HTMLHeadingElement>(null);
  const alert = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (error) alert.current?.focus();
  }, [error]);
  const { destination, revision, verified, accepted, challenge, legalName } = progress;
  const masked = !!challenge || verified;
  const canCancel = !!revision && (!emailVerified || !!destination);
  const editing = editingDetails || !canCancel;
  const steps = contactSteps(progress, emailVerified);
  const contactComplete = steps.every(([, done]) => done);
  const bidderComplete = contactComplete && accepted.bidder;
  const sellerComplete = contactComplete && accepted.seller;

  async function update(request: RegistrationRequest) {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const { data } = await api.post<RegistrationProgress>("/api/account/marketplace-registration", request);
      setProgress(data);
      setEditing(false);
      setMessage({
        name: "Name saved.", details: "Details saved.", send: "Code sent. You can request another in one minute.",
        check: "Phone verified for buying and selling.", "accept-bidder": "Bidder registration complete.",
        "accept-seller": "Seller registration complete.",
      }[request.action]);
      const target = request.action === "accept-seller" ? sellerHeading : request.action === "accept-bidder" ? bidderHeading : heading;
      target.current?.focus();
    } catch (cause) {
      setError(getApiErrorMessage(cause, "Refresh this page to check your progress before trying again."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div id="register-to-bid" className="scroll-mt-24 space-y-5 text-sm text-slate-950">
      <section aria-labelledby="registration-heading" className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 sm:p-6">
        <div>
          <h2 id="registration-heading" ref={heading} tabIndex={-1} className="scroll-mt-24 text-lg font-bold focus:outline-none">
            Private Contact Details
          </h2>
          <p className="mt-1 leading-6 text-slate-600">Use the same details for buying and selling. We check access to your email and phone. Your name is self-reported. These checks do not establish identity or vehicle ownership.</p>
        </div>
        <ol id="verify-email" className="grid scroll-mt-24 grid-cols-1 gap-2 sm:grid-cols-3">
          {steps.map(([step, done], index) => (
            <li key={step} className="flex items-center gap-2 font-semibold">
              <span className={`grid size-6 shrink-0 place-items-center rounded-full text-xs ${done ? "bg-emerald-100 text-emerald-800" : "bg-slate-100 text-slate-600"}`}>
                {done ? <FiCheck aria-hidden /> : index + 1}
              </span>{stepLabels[step][done ? "done" : "pending"]}
            </li>
          ))}
        </ol>
        {editing ? (
          <form method="post" className="space-y-3" onSubmit={event => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            const name = { legalName: String(data.get("legalName")), revision };
            void update(emailVerified
              ? { action: "details", ...name, phone: String(data.get("phone")).trim() || undefined }
              : { action: "name", ...name });
          }}>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="font-semibold">Full legal name
                <input className={field} name="legalName" autoComplete="name" defaultValue={legalName} maxLength={150} required />
              </label>
              {emailVerified && <label className="font-semibold">Mobile number
                <input className={field} type="tel" name="phone" defaultValue={destination.startsWith("+") ? destination : ""} autoComplete="tel" maxLength={40} required={!masked} placeholder={masked ? destination : "+1 202 555 0123"} aria-describedby="phone-help" />
              </label>}
            </div>
            <p id="phone-help" className="text-slate-600">Your public name stays the same.
              {emailVerified && " Include + and your country code."}
              {emailVerified && masked && ` Leave blank to keep ${destination}.`}
              {emailVerified && destination && " Changing your number pauses new bids and listing submissions until you verify the new number. Your agreements stay in place."}</p>
            <div className="flex gap-4">
              <button className={primary} disabled={busy}>{emailVerified ? "Save Details" : "Save Name"}</button>
              {canCancel && <button className={secondary} type="button" disabled={busy} onClick={() => { setEditing(false); setError(""); }}>Cancel</button>}
            </div>
          </form>
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-x-4 border-t border-slate-100 pt-3">
              <span className="min-w-0 break-words">{legalName}{destination && ` · ${destination}`}</span>
              <button type="button" className={secondary} disabled={busy} onClick={() => { setEditing(true); setError(""); setMessage(""); }}>{emailVerified ? "Edit Details" : "Edit Name"}</button>
            </div>
            {emailVerified && !verified && revision ? (
              <div className="space-y-3">
                <p>Check the number above before requesting a verification text from BidLane through Twilio. Message and data rates may apply.</p>
                {challenge && <form method="post" key={challenge} className="flex flex-wrap items-end gap-3" onSubmit={event => {
                  event.preventDefault();
                  void update({ action: "check", challenge, code: String(new FormData(event.currentTarget).get("code")) });
                }}>
                  <label className="font-semibold">SMS code
                    <input className={field} name="code" autoComplete="one-time-code" inputMode="numeric" maxLength={10} required />
                  </label>
                  <button className={primary} disabled={busy}>Verify Phone</button>
                </form>}
                <button className={challenge ? secondary : primary} type="button" disabled={busy}
                  onClick={() => void update({ action: "send", revision })}>{challenge ? "Resend Code" : "Send Code"}</button>
              </div>
            ) : null}
          </>
        )}
        {!emailVerified && (
          <EmailVerification onVerified={restoreFocus => {
            setConfirmed(true);
            setMessage("Your email is already verified.");
            if (restoreFocus) heading.current?.focus();
          }} />
        )}
      </section>
      <section aria-labelledby="bidder-heading" className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 sm:p-6">
        <h2 id="bidder-heading" ref={bidderHeading} tabIndex={-1} className="scroll-mt-24 text-lg font-bold focus:outline-none">{bidderComplete ? "Bidder Registration Complete" : "Register to Bid"}</h2>
        <p className="leading-6 text-slate-600">Register once for all auctions. No card or fee required. We do not check available funds.</p>
        {!contactComplete ? (
          <p>Complete your <a className={secondary} href="#registration-heading">private contact details</a> before bidding.</p>
        ) : !accepted.bidder && !editing ? (
          <form method="post" className="space-y-3 rounded-lg bg-slate-50 p-4" onSubmit={event => {
            event.preventDefault();
            void update({ action: "accept-bidder", version: agreements.bidder.version });
          }}>
            <h3 className="font-bold">Bidding Agreement · Version {agreements.bidder.version}</h3>
            <p className="leading-6">I will review each listing before bidding. I understand that I cannot cancel an accepted bid myself. If I win and any reserve is met, I commit to buying the vehicle for my bid amount and arranging payment, paperwork and pickup directly with the seller.</p>
            <label className="flex items-center gap-2 font-semibold">
              <input type="checkbox" required className="rounded text-slate-950 focus:ring-amber-500" />
              I accept the bidding agreement
            </label>
            <button className={primary} disabled={busy}>Complete Registration</button>
          </form>
        ) : null}
        {accepted.bidder && <p className="font-semibold text-emerald-800">Bidding agreement accepted · Version {agreements.bidder.version}</p>}
        {bidderComplete && origin.target && (
          <a className="inline-block rounded-lg bg-amber-400 px-5 py-3 font-bold hover:bg-amber-300" href={`/listing/${origin.target}#bids`} onClick={origin.clear}>Return to Listing</a>
        )}
      </section>
      <section id="register-to-sell" aria-labelledby="seller-heading" className="scroll-mt-24 space-y-4 rounded-xl border border-slate-200 bg-white p-5 sm:p-6">
        <h2 id="seller-heading" ref={sellerHeading} tabIndex={-1} className="scroll-mt-24 text-lg font-bold focus:outline-none">
          {sellerComplete ? "Seller Registration Complete" : "Register to Sell"}
        </h2>
        <p className="leading-6 text-slate-600">Register once for all your vehicles. You can save a private draft first. You decide when to submit each listing for review.</p>
        {!contactComplete && <p>Complete your <a className={secondary} href="#registration-heading">private contact details</a> before selling.</p>}
        {accepted.seller ? (
          <p className="font-semibold text-emerald-800">Seller agreement accepted · Version {agreements.seller.version}</p>
        ) : (
          <form method="post" className="space-y-3 rounded-lg bg-slate-50 p-4" onSubmit={event => {
            event.preventDefault();
            void update({ action: "accept-seller", version: agreements.seller.version });
          }}>
            <h3 className="font-bold">Seller Agreement · Version {agreements.seller.version}</h3>
            <ul className="list-disc space-y-2 pl-5 leading-6">
              <li>I have legal authority to sell each vehicle I list. I will describe it accurately and use recent photos I have the right to share.</li>
              <li>I will disclose known defects, title or lien issues, accident history, modifications and other material facts.</li>
              <li>I will keep the vehicle available during the auction, cooperate with questions and inspection requests, and never manipulate bidding.</li>
              <li>If the highest bid meets the reserve or there is no reserve, I will complete the sale with the winning bidder on the listed terms, subject to applicable law.</li>
            </ul>
            {contactComplete && !editing && <>
              <label className="flex items-center gap-2 font-semibold">
                <input type="checkbox" required className="rounded text-slate-950 focus:ring-amber-500" />
                I accept the seller agreement
              </label>
              <button className={primary} disabled={busy}>Complete Seller Registration</button>
            </>}
          </form>
        )}
      </section>
      <p role="status" className={busy || message ? "font-medium text-emerald-800" : "sr-only"}>{busy ? "Please wait…" : message}</p>
      {error && <div role="alert" ref={alert} tabIndex={-1} className="scroll-mt-24 font-medium text-rose-700">
        {error} <button type="button" className={secondary} onClick={() => window.location.reload()}>Refresh Progress</button>
      </div>}
    </div>
  );
}
