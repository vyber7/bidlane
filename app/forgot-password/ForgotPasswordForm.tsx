"use client";
import axios from "axios";
import Link from "next/link";
import { useId, useRef, useState } from "react";
import { passwordResetRequestSchema } from "@/domain/schemas/password-reset";
import { getApiErrorMessage } from "@/server/platform/api-error";

export default function ForgotPasswordForm() {
  const [email, setEmail] = useState("");
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [emailError, setEmailError] = useState("");
  const busy = useRef(false);
  const emailInput = useRef<HTMLInputElement>(null);
  const emailErrorId = `${useId()}-email-error`;
  return <section className="rounded-2xl border border-slate-200 bg-white p-6 sm:p-8">
    <p className="text-xs font-bold uppercase tracking-widest text-amber-700">Account recovery</p>
    <h1 className="mt-3 text-3xl font-black">Forgot Your Password?</h1>
    <p className="mt-3 text-sm leading-6 text-slate-600">Enter your sign-in email to request a reset link. If you use Google or GitHub, continue with that sign-in method instead.</p>
    <form className="mt-6 space-y-4" noValidate aria-busy={sending} onSubmit={async (event) => {
      event.preventDefault(); if (busy.current) return;
      setError(""); setMessage(""); setEmailError("");
      const parsed = passwordResetRequestSchema.safeParse({ email });
      if (!parsed.success) {
        setEmailError(parsed.error.issues[0].message);
        emailInput.current?.focus();
        return;
      }
      busy.current = true; setSending(true);
      try {
        const response = await axios.post<{ message: string }>("/api/forgot-password", parsed.data);
        setMessage(response.data.message);
      } catch (error) { setError(getApiErrorMessage(error, "Could not request a reset link. Please try again.")); }
      finally { busy.current = false; setSending(false); }
    }}>
      <div>
        <label className="block text-sm font-semibold text-slate-700">Email address
          <input ref={emailInput} type="email" name="email" autoComplete="email" spellCheck={false} required maxLength={254} placeholder="you@example.com…" value={email} aria-invalid={Boolean(emailError)} aria-describedby={emailError ? emailErrorId : undefined} onChange={(event) => { setEmail(event.target.value); setEmailError(""); }} disabled={sending} className="mt-2 block w-full rounded-xl border border-slate-300 px-4 py-3 hover:border-slate-400 focus:border-amber-500 focus:ring-2 focus:ring-amber-500 disabled:opacity-60 aria-[invalid=true]:border-rose-600" />
        </label>
        {emailError && <p id={emailErrorId} role="alert" className="mt-2 text-sm text-rose-700">{emailError}</p>}
      </div>
      <button type="submit" disabled={sending} className="w-full rounded-full bg-amber-400 px-5 py-3 font-bold text-slate-950 hover:bg-amber-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-600 disabled:opacity-60">{sending ? "Requesting…" : "Send Reset Link"}</button>
    </form>
    {message && <p role="status" className="mt-4 rounded-xl bg-emerald-50 p-4 text-sm leading-6 text-emerald-900">{message} Allow a minute for delivery and check your spam folder.</p>}
    {error && <p role="alert" className="mt-4 text-sm text-rose-700">{error}</p>}
    <Link href="/signin" className="mt-6 inline-block text-sm font-bold underline decoration-amber-400 underline-offset-4">Back to Sign In</Link>
  </section>;
}
