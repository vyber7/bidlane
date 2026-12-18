export const smsCooldownSeconds = 60;
export const biddingAgreementVersion = "1";

export type BidderRegistration = {
  legalName?: string;
  phone?: string;
  phoneVerifiedAt?: Date | null;
  agreementVersion?: string;
  acceptedAt?: Date;
};

export function acceptedAgreement(record: BidderRegistration | null) {
  return !!record?.acceptedAt && record.agreementVersion === biddingAgreementVersion;
}

// Email verification remains a separate prerequisite for every new bid.
export function registeredBidder(record: BidderRegistration | null) {
  return !!(record?.legalName?.trim() && record.phone && record.phoneVerifiedAt && acceptedAgreement(record));
}

export type RegistrationProgress = {
  legalName: string;
  destination: string;
  revision: string | null;
  verified: boolean;
  accepted: boolean;
  challenge: string | null;
};
