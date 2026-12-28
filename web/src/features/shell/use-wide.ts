import { useSyncExternalStore } from 'react';

/** Wider than a phone, as `Split` draws it: the list and an email side by side. */
const WIDE = '(min-width: 701px)';

function subscribe(change: () => void) {
  const media = window.matchMedia?.(WIDE);
  media?.addEventListener('change', change);
  return () => media?.removeEventListener('change', change);
}

export function useWide(): boolean {
  return useSyncExternalStore(subscribe, () => window.matchMedia?.(WIDE).matches ?? false);
}
