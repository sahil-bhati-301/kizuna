import { useEffect, useRef } from 'react';

/** Moves the focus to what is new on the screen, so keyboard and screen reader follow it. */
export function useFocusOnMount<T extends HTMLElement>(enabled = true) {
  const ref = useRef<T>(null);
  useEffect(() => {
    if (enabled) ref.current?.focus();
  }, [enabled]);
  return ref;
}
