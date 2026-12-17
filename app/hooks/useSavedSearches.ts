"use client";

import { useState } from "react";
import type { SavedSearch } from "@/domain/auction/saved-search";
import { api, getApiErrorMessage } from "./api-client";

export default function useSavedSearches(initial: SavedSearch[]) {
  const [searches, setSearches] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function change(search: SavedSearch, saved: boolean) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const { data } = await api.patch<{ searches: SavedSearch[] }>("/api/account/saved-searches", { search, saved });
      setSearches(data.searches);
    } catch (cause) {
      setError(getApiErrorMessage(cause, "Couldn’t update saved searches. Please try again."));
    } finally {
      setBusy(false);
    }
  }

  return { searches, busy, error, change };
}
