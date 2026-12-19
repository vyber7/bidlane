export const smsCooldownSeconds = 60;
export const biddingAgreementVersion = "1";
export const sellerAgreementVersion = "1";

export type BidderRegistration = {
  legalName?: string;
  phone?: string;
  phoneVerifiedAt?: Date | null;
  agreementVersion?: string;
  acceptedAt?: Date;
  sellerAgreementVersion?: string;
  sellerAcceptedAt?: Date;
};

export function acceptedAgreement(record: BidderRegistration | null) {
  return !!record?.acceptedAt && record.agreementVersion === biddingAgreementVersion;
}

export function acceptedSellerAgreement(record: BidderRegistration | null) {
  return !!record?.sellerAcceptedAt && record.sellerAgreementVersion === sellerAgreementVersion;
}

// Both actions separately check the account's verified email and role-specific restrictions.
function hasVerifiedContact(record: BidderRegistration | null) {
  return !!(record?.legalName?.trim() && record.phone?.trim() && record.phoneVerifiedAt);
}

export function registeredBidder(record: BidderRegistration | null) {
  return hasVerifiedContact(record) && acceptedAgreement(record);
}

export function registeredSeller(record: BidderRegistration | null) {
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
