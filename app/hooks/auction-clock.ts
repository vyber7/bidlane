"use client";

// The page's one countdown source. Every countdown and every Auction view's
// deadline check reads this clock, which ticks once a second while anything
// listens and stops when nothing does.
const listeners = new Set<() => void>();
let now: number | null = null;
let timer: ReturnType<typeof setInterval> | undefined;

/** Listens to the clock's ticks. Returns a function that stops listening. */
export function subscribeClock(listener: () => void) {
  listeners.add(listener);
  if (timer === undefined) {
    now = Date.now();
    timer = setInterval(() => {
      now = Date.now();
      listeners.forEach((notify) => notify());
    }, 1000);
  }

  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      clearInterval(timer);
      timer = undefined;
      now = null;
    }
  };
}

/** The clock's last reading, or null while nothing listens. */
export const clockNow = () => now;
