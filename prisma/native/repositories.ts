import { marketplaceRegistrationRepository } from "./marketplace-registration";
import { sanctionRepository } from "./sanctions";
import { savedSearchRepository } from "./saved-searches";
import type { ClientSession, Db } from "mongodb";
import { assetRepository } from "./assets";
import { quotaRepository, type QuotaDocument } from "./quotas";
import { recoveryRepositories } from "./recovery";
import { authRepositories } from "./auth";
import { auctionRepositories } from "./auctions";
import { notificationRepository } from "./notifications";
import { draftRepository } from "./drafts";
import { listingAuthoringRepository } from "./listing-authoring";
import { engagementRepositories } from "./engagement";
import { notificationEmailRepository } from "./notification-emails";
import { emailVerificationRepository } from "./email-verification";
import { problemReportRepository } from "./problem-reports";
import { completionRepository } from "./completion";

export function createNativeRepositories(
  database: Db,
  session?: ClientSession,
) {
  return {
    ...authRepositories(database, session),
    ...auctionRepositories(database, session),
    ...engagementRepositories(database, session),
    savedSearches: savedSearchRepository(database, session),
    notifications: notificationRepository(database, session),
    notificationEmails: notificationEmailRepository(database, session),
    emailVerifications: emailVerificationRepository(database, session),
    marketplaceRegistrations: marketplaceRegistrationRepository(database, session),
    sanctions: sanctionRepository(database, session),
    problemReports: problemReportRepository(database, session),
    completion: completionRepository(database, session),
    drafts: draftRepository(database, session),
    listingAuthoring: listingAuthoringRepository(database, session),
    quotas: {
      contact: quotaRepository(
        database.collection<QuotaDocument>("ContactRateLimit"),
        session,
      ),
      upload: quotaRepository(
        database.collection<QuotaDocument>("UploadQuota"),
        session,
      ),
      abuse: quotaRepository(
        database.collection<QuotaDocument>("AbuseQuota"),
        session,
      ),
      passwordReset: quotaRepository(
        database.collection<QuotaDocument>("PasswordResetQuota"),
        session,
      ),
    },
    assets: assetRepository(database, session),
    ...recoveryRepositories(database, session),
  };
}

export type NativeRepositories = ReturnType<typeof createNativeRepositories>;
