import { api, getApiErrorMessage } from "@/app/hooks/api-client";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { FiLoader } from "react-icons/fi";

export default function EmailVerification({ onVerified }: { onVerified: (restoreFocus: boolean) => void }) {
  const router = useRouter();
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const busy = useRef(false);
  const sendButton = useRef<HTMLButtonElement>(null);

  // The verification link can open in a different tab. Read the account again
  // when the user returns, without requesting another email.
  useEffect(() => {
    const refresh = () => router.refresh();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [router]);

  async function sendVerification() {
    if (busy.current) return;
    busy.current = true;
    setSending(true);
    setMessage("");
    setError("");
    try {
      const response = await api.post<{ verified?: true; sent?: true }>("/api/account/verify-email");
      if (response.data.verified) {
        onVerified(document.activeElement === sendButton.current);
      } else {
        setMessage("Check your inbox for a verification link. It expires in 30 minutes. You can request another in one minute.");
      }
    } catch (error) {
      setError(getApiErrorMessage(error, "Could not send verification email. Please try again."));
    } finally {
      busy.current = false;
      setSending(false);
    }
  }

  return (
    <div className="border-t border-slate-100 pt-3">
      <p className="leading-6 text-slate-600">
        Verify your sign-in email to continue. Your public seller profile will show an email verified badge. Your email address stays private.
      </p>
      <button
        ref={sendButton}
        type="button"
        aria-disabled={sending}
        onClick={() => void sendVerification()}
        className="mt-4 inline-flex items-center gap-2 rounded-lg bg-slate-950 px-4 py-3 font-bold text-white hover:bg-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900 aria-disabled:cursor-wait aria-disabled:opacity-50"
      >
        {sending ? <><FiLoader aria-hidden="true" className="animate-spin motion-reduce:animate-none" /> Sending…</> : "Send Verification Email"}
      </button>
      <p role="status" className={message ? "mt-3 text-emerald-800" : "sr-only"}>{message}</p>
      {error && <p role="alert" className="mt-3 text-rose-700">{error}</p>}
    </div>
  );
}
