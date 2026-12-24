import { useRef, type TouchEvent } from "react";

export function useSwipe(step: (direction: number) => void) {
  const start = useRef<{ clientX: number; clientY: number } | null>(null);
  return {
    onTouchStart(e: TouchEvent) {
      start.current = e.touches.length === 1 ? e.touches[0] : null;
    },
    onTouchEnd(e: TouchEvent) {
      const from = start.current;
      start.current = null;
      if (!from || e.touches.length) return;
      const to = e.changedTouches[0];
      const dx = to.clientX - from.clientX;
      if (
        Math.abs(dx) > 55 &&
        Math.abs(dx) > 1.5 * Math.abs(to.clientY - from.clientY)
      )
        step(dx < 0 ? 1 : -1);
    },
    onTouchCancel() {
      start.current = null;
    },
  };
}
