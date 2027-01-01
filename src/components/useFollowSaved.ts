import { useEffect, useRef } from "react";

/**
 * A form opened from a saved record follows that record while nobody has
 * typed in it. Once someone has, a reload keeps what they typed. Another
 * record (`id`) always starts the form again.
 */
export function useFollowSaved<T>(id: string | undefined, saved: T | undefined, typed: T, show: (saved: T) => void) {
  const key = JSON.stringify(saved);
  const last = useRef({ id, key });
  useEffect(() => {
    const before = last.current;
    last.current = { id, key };
    if (saved === undefined || (before.id === id && before.key === key)) return;
    if (before.id !== id || before.key === undefined || before.key === JSON.stringify(typed)) show(saved);
  });
}
