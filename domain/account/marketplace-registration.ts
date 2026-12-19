export const smsCooldownSeconds = 60;
export const biddingAgreementVersion = "1";
export const sellerAgreementVersion = "1";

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
  agreementVersion?: string;
  acceptedAt?: Date;
  sellerAgreementVersion?: string;
  sellerAcceptedAt?: Date;
};

export function acceptedAgreement(record: MarketplaceRegistration | null) {
  return !!record?.acceptedAt && record.agreementVersion === biddingAgreementVersion;
}

export function acceptedSellerAgreement(record: MarketplaceRegistration | null) {
  return !!record?.sellerAcceptedAt && record.sellerAgreementVersion === sellerAgreementVersion;
}

// Both actions separately check the account's verified email and role-specific restrictions.
function hasVerifiedContact(record: MarketplaceRegistration | null) {
  return !!(record?.legalName?.trim() && record.phone?.trim() && record.phoneVerifiedAt);
}

export function registeredBidder(record: MarketplaceRegistration | null) {
  return hasVerifiedContact(record) && acceptedAgreement(record);
}

export function registeredSeller(record: MarketplaceRegistration | null) {
  return hasVerifiedContact(record) && acceptedSellerAgreement(record);
}

export type RegistrationProgress = {
  legalName: string;
  destination: string;
  revision: string | null;
  verified: boolean;
  accepted: boolean;
  sellerAccepted: boolean;
  challenge: string | null;
};
