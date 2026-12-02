"use client";

import { useSyncExternalStore } from "react";
import { formatAuctionCountdown } from "@/domain/utils/format";
import { clockNow, subscribeClock } from "./auction-clock";

const getSnapshot = clockNow;
const getServerSnapshot = () => null;
const subscribeInactive = () => () => {};

export default function useCountDown(targetDate: Date | string | null) {
  const endTime = targetDate === null ? NaN : new Date(targetDate).getTime();
  const active = Number.isFinite(endTime);
  const currentTime = useSyncExternalStore(
    active ? subscribeClock : subscribeInactive,
    active ? getSnapshot : getServerSnapshot,
    getServerSnapshot
  );
  const remainingMs = currentTime !== null && Number.isFinite(endTime)
    ? Math.max(0, endTime - currentTime)
    : null;

  return {
    currentTime,
    ticking: active,
    remainingMs,
    expired: remainingMs !== null && remainingMs === 0,
    timeLeft: remainingMs === null ? "" : formatAuctionCountdown(remainingMs),
  };
}
