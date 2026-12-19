import type { ReactNode } from "react";
import type { ContactStep } from "@/domain/account/marketplace-registration";

/** A Seller registration step the editor can name. */
export type SellerStep = ContactStep | "seller-agreement";
export const allSellerSteps: readonly SellerStep[] = ["legal-name", "phone", "seller-agreement"];

const stepGuidance: Record<SellerStep, string> = {
  "legal-name": "provide your full legal name privately",
  phone: "confirm your mobile number by SMS",
  "seller-agreement": "accept the seller agreement",
};

/**
 * What still stands between the seller and Submission: the steps left, as
 * guidance, and whether Submission is blocked. During the rollout preview,
 * registration is offered but only verified email and restrictions block.
 */
export function sellerReadiness({ emailVerified, missingSteps, registrationRequired, restricted }: {
  emailVerified: boolean;
  missingSteps: readonly SellerStep[];
  registrationRequired: boolean;
  restricted: boolean;
}) {
  const remaining = [...(!emailVerified ? ["verify your email"] : []), ...missingSteps.map((step) => stepGuidance[step])];
  return { remaining, blocked: restricted || !emailVerified || (registrationRequired && remaining.length > 0) };
}

/** Explains the steps left before Submission. `children` is the editor's way to registration. */
export default function SellerReadinessNotice({ remaining, registrationRequired, restricted, children }: {
  remaining: string[];
  registrationRequired: boolean;
  restricted: boolean;
  children: ReactNode;
}) {
  if (!remaining.length) return null;
  return (
    <div className="my-4 flex flex-wrap items-center gap-3 rounded-xl bg-amber-50 p-4">
      <p className="min-w-48 flex-1 text-sm leading-6 text-slate-700">
        {registrationRequired ? "Before submitting" : "To register to sell"}, {new Intl.ListFormat("en").format(remaining)}.{" "}
        {restricted ? "Registration cannot lift a selling restriction." : "You can keep working privately or save and return here after registration."}
      </p>
      {children}
    </div>
  );
}
