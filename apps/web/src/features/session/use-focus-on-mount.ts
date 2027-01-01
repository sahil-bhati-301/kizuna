import { useEffect, useRef } from 'react';

/** Marks the element that took the focus, for a dialog that closes after the screen has changed. */
export const FOCUS_ON_MOUNT = 'data-focus-on-mount';

/** Moves the focus to what is new on the screen, so keyboard and screen reader follow it. */
export function useFocusOnMount<T extends HTMLElement>(enabled = true) {
  const ref = useRef<T>(null);
  useEffect(() => {
    if (!enabled) return;
    ref.current?.setAttribute(FOCUS_ON_MOUNT, '');
    ref.current?.focus();
  }, [enabled]);
  return ref;
}
