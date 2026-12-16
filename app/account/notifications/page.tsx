import SavedSearches from "@/app/account/components/SavedSearches";
import type { Metadata } from "next";
import NotificationsCenter from "@/app/account/components/NotificationsCenter";
import { getAccountUser } from "@/server/queries/current-user";
import { getNotificationFeed } from "@/server/queries/notifications";
import { getNativeRepositories } from "@/server/platform/native-repositories";
import EmailNotificationSettings from "@/app/account/components/EmailNotificationSettings";

export const metadata: Metadata = { title: "Notifications" };

export default async function Notifications({ searchParams }: {
  searchParams: Promise<{ view?: string | string[] }>;
}) {
  const currentUser = await getAccountUser();
  if (!currentUser) return null;
  const { view } = await searchParams;
  const initialView = (Array.isArray(view) ? view[0] : view) === "unread" ? "unread" : "all";
  const [first, preferences, searches] = await Promise.all([
    getNotificationFeed(currentUser.id, { unreadOnly: initialView === "unread" }),
    getNativeRepositories().users.preferences(currentUser.id),
    getNativeRepositories().savedSearches.list(currentUser.id),
  ]);
  // The first page has no cursor to refuse.
  if (!first.ok) throw new Error(`Unable to load notifications: ${first.reason}`);
  return (
    <div key={currentUser.id}>
      <SavedSearches initial={searches} />
      <details className="mb-5">
        <summary className="cursor-pointer rounded-xl border border-slate-200 bg-white px-5 py-4 font-bold text-slate-950">
          Email Preferences
        </summary>
        <div className="mt-3">
          <EmailNotificationSettings initialEnabled={preferences?.outbidEmailsEnabled ?? true} />
          <EmailNotificationSettings preference="endingSoonEmailsEnabled" initialEnabled={preferences?.endingSoonEmailsEnabled ?? true} />
          <EmailNotificationSettings preference="reviewEmailsEnabled" initialEnabled={preferences?.reviewEmailsEnabled ?? true} />
          <EmailNotificationSettings preference="auctionStartEmailsEnabled" initialEnabled={preferences?.auctionStartEmailsEnabled ?? false} />
          <EmailNotificationSettings preference="savedSearchEmailsEnabled" initialEnabled={preferences?.savedSearchEmailsEnabled ?? false} />
          <EmailNotificationSettings preference="completionEmailsEnabled" initialEnabled={preferences?.completionEmailsEnabled ?? false} />
          <EmailNotificationSettings preference="auctionResultEmailsEnabled" initialEnabled={preferences?.auctionResultEmailsEnabled ?? true} />
        </div>
      </details>
      <NotificationsCenter initialFeed={first.feed} initialView={initialView} userId={currentUser.id} />
    </div>
  );
}
