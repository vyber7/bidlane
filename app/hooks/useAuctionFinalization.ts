"use client";

import axios from "axios";
import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";
import { toast } from "react-hot-toast";
import { logger } from "@/server/platform/logger";
import { getApiErrorMessage } from "@/server/platform/api-error";

// Finalization requests in flight, keyed by Listing and deadline.
// Every view of the same Closing Auction shares one request; once it settles
// it is forgotten, so a later view may ask again (the endpoint is idempotent).
const inFlight = new Map<string, Promise<unknown>>();
const listingListeners = new Map<string, Set<(event: "started" | "settled") => void>>();
const getServerPending = () => false;

const requestKey = (listingId: string, deadline: string) => `${listingId}:${deadline}`;

function requestFinalization(listingId: string, deadline: string) {
  const key = requestKey(listingId, deadline);
  const pending = inFlight.get(key);
  if (pending) return pending;

  const request = axios.post("/api/auction-finalize", { listingId }).finally(() => {
    inFlight.delete(key);
    listingListeners.get(listingId)?.forEach((listener) => listener("settled"));
  });
  inFlight.set(key, request);
  listingListeners.get(listingId)?.forEach((listener) => listener("started"));
  return request;
}

/**
 * Asks for Finalization once per deadline while the Auction is Closing, and
 * offers a manual retry. `finalizing` is true while either is in flight for
 * the current deadline. `refresh` runs whenever a request settles.
 */
export default function useAuctionFinalization({ listingId, deadline, closing, refresh }: {
  listingId: string;
  deadline: Date | null;
  closing: boolean;
  refresh: () => void;
}) {
  const deadlineId = deadline?.toISOString() ?? "";
  const key = requestKey(listingId, deadlineId);
  const requested = useRef<string | null>(null);

  const subscribe = useCallback((onChange: () => void) => {
    let listeners = listingListeners.get(listingId);
    if (!listeners) {
      listeners = new Set();
      listingListeners.set(listingId, listeners);
    }
    const listener = (event: "started" | "settled") => {
      onChange();
      // Even an earlier deadline's refusal can reveal an Extension we missed.
      if (event === "settled") refresh();
    };
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
      if (listeners.size === 0) listingListeners.delete(listingId);
    };
  }, [listingId, refresh]);
  const getPending = useCallback(() => inFlight.has(key), [key]);
  const finalizing = useSyncExternalStore(subscribe, getPending, getServerPending);

  useEffect(() => {
    if (!closing || requested.current === key) return;
    requested.current = key;
    void requestFinalization(listingId, deadlineId).catch((error: unknown) => {
      if (requested.current === key) requested.current = null;
      logger.warn("auction.auto_finalize_client_failed", { listingId, error: String(error) });
    });
  }, [closing, deadlineId, key, listingId]);

  const retry = useCallback(async () => {
    try {
      await requestFinalization(listingId, deadlineId);
    } catch (error) {
      logger.error("auction.finalize.client_failed", error, { listingId });
      toast.error(getApiErrorMessage(error, "The auction results could not be finalized. Please try again."));
    }
  }, [deadlineId, listingId]);

  return { finalizing, retry };
}
