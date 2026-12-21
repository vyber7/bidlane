export const smsCooldownSeconds = 60;

/** The two sides of a Marketplace registration. */
export type RegistrationRole = "bidder" | "seller";

/**
 * Each role's agreement: the version Profile displays and accepts, and the
 * fields that record its acceptance. The one place a role's fields are named.
 */
export const agreements = {
  bidder: { version: "1", versionField: "bidderAgreementVersion", acceptedField: "bidderAcceptedAt" },
  seller: { version: "1", versionField: "sellerAgreementVersion", acceptedField: "sellerAcceptedAt" },
} as const satisfies Record<RegistrationRole, { version: string; versionField: string; acceptedField: string }>;

/**
 * An account's one private registration record, shared by buying and selling:
 * the contact details and phone verification both roles reuse, plus each
 * role's separately accepted agreement. Bidder and Seller registration are
 * each complete when the shared contact is verified and that role's agreement
 * is current.
 */
export type MarketplaceRegistration = {
  legalName?: string;
  phone?: string;
  phoneVerifiedAt?: Date | null;
  bidderAgreementVersion?: string;
  bidderAcceptedAt?: Date;
  sellerAgreementVersion?: string;
  sellerAcceptedAt?: Date;
};

export function acceptedAgreement(record: MarketplaceRegistration | null, role: RegistrationRole) {
  const { version, versionField, acceptedField } = agreements[role];
  return !!record?.[acceptedField] && record[versionField] === version;
}

/** Whether the stored number has passed an SMS check since it last changed. */
export function phoneVerified(record: Pick<MarketplaceRegistration, "phone" | "phoneVerifiedAt"> | null) {
  return !!(record?.phone?.trim() && record.phoneVerifiedAt);
}

// Both actions separately check the account's verified email and role-specific restrictions.
// The repository's acceptance filter states the same rule as a query, so a
// change here must change it too.
function hasVerifiedContact(record: MarketplaceRegistration | null) {
  return !!record?.legalName?.trim() && phoneVerified(record);
}

/** Whether the account's Bidder or Seller registration is complete. */
export function registeredAs(record: MarketplaceRegistration | null, role: RegistrationRole) {
  return hasVerifiedContact(record) && acceptedAgreement(record, role);
}

export type RegistrationProgress = {
  legalName: string;
  destination: string;
  revision: string | null;
  verified: boolean;
  accepted: Record<RegistrationRole, boolean>;
  challenge: string | null;
};

/** A step both registrations share. */
export type ContactStep = "legal-name" | "email" | "phone";

/** A step toward a Bidder or Seller registration that the registration record tracks. */
export type RegistrationStep = ContactStep | `${RegistrationRole}-agreement`;

/** Profile and the editor share this order. Email verification belongs to the account. */
export function contactSteps(progress: Pick<RegistrationProgress, "legalName" | "verified">, emailVerified: boolean): [ContactStep, boolean][] {
  return [["legal-name", !!progress.legalName.trim()], ["email", emailVerified], ["phone", progress.verified]];
}

/** The steps the role's registration still needs, in Profile's order. */
export function missingSteps<R extends RegistrationRole>(progress: RegistrationProgress, role: R, emailVerified: boolean): (ContactStep | `${R}-agreement`)[] {
  const steps: [ContactStep | `${R}-agreement`, boolean][] = [...contactSteps(progress, emailVerified), [`${role}-agreement`, progress.accepted[role]]];
  return steps.filter(([, done]) => !done).map(([step]) => step);
}
