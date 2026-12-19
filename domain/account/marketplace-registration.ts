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

// Both actions separately check the account's verified email and role-specific restrictions.
function hasVerifiedContact(record: MarketplaceRegistration | null) {
  return !!(record?.legalName?.trim() && record.phone?.trim() && record.phoneVerifiedAt);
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
