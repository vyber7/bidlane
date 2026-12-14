"use client";

import { useRef, type TouchEvent } from "react";

const minSwipeDistance = 50;

export default function useHorizontalSwipe(showPrevious: () => void, showNext: () => void) {
  const swipeStart = useRef<{ x: number; y: number } | null>(null);

  return {
    onTouchStart(event: TouchEvent) {
      const touch = event.touches[0];
      swipeStart.current = event.touches.length === 1 && touch ? { x: touch.clientX, y: touch.clientY } : null;
    },
    onTouchEnd(event: TouchEvent) {
      const start = swipeStart.current;
      const touch = event.changedTouches[0];
      swipeStart.current = null;
      if (!start || !touch) return;
      const dx = touch.clientX - start.x;
      const dy = touch.clientY - start.y;
      // Leave vertical scrolling, short taps and pinch gestures alone.
      if (Math.abs(dx) < minSwipeDistance || Math.abs(dx) <= Math.abs(dy)) return;
      if (dx < 0) showNext();
      else showPrevious();
    },
    onTouchCancel() {
      swipeStart.current = null;
    },
  };
}
