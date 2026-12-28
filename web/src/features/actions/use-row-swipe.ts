import { type PointerEvent, useRef, useState } from 'react';

/** How far a row is pulled before it acts. */
export const SWIPE = 90;

export interface SwipeSides {
  /** Pulled left. */
  left?: (() => void) | undefined;
  /** Pulled right. */
  right?: (() => void) | undefined;
}

/**
 * A row pulled sideways by a finger: past `SWIPE` it acts when lifted. A mostly vertical move
 * scrolls, and ends the pull.
 */
export function useRowSwipe({ left, right }: SwipeSides) {
  const start = useRef<{ x: number; y: number; id: number }>(undefined);
  const [offset, setOffset] = useState(0);
  const end = () => {
    start.current = undefined;
    setOffset(0);
  };
  return {
    offset,
    props: {
      onPointerDown: (event: PointerEvent) => {
        if (event.pointerType !== 'touch' || (!left && !right)) return;
        start.current = { x: event.clientX, y: event.clientY, id: event.pointerId };
      },
      onPointerMove: (event: PointerEvent) => {
        const from = start.current;
        if (!from || from.id !== event.pointerId) return;
        const x = event.clientX - from.x;
        const y = event.clientY - from.y;
        if (Math.abs(y) > Math.abs(x) && Math.abs(y) > 10) return end();
        setOffset((x < 0 && !left) || (x > 0 && !right) ? 0 : x);
      },
      onPointerUp: () => {
        if (start.current && offset <= -SWIPE) left?.();
        else if (start.current && offset >= SWIPE) right?.();
        end();
      },
      onPointerCancel: end,
    },
  };
}
