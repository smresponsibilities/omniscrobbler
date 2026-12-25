export interface DebouncedFunction<A extends unknown[]> {
  (...args: A): void;
  /** Drop a pending trailing invocation without running it. */
  cancel(): void;
  /** True when an invocation is scheduled but has not run yet. */
  readonly pending: boolean;
}

/**
 * Trailing-edge debounce: collapse a burst of calls into one run `waitMs` after
 * the last call, with the latest arguments. Used for search inputs whose every
 * keystroke would otherwise trigger a full ledger query.
 */
export function debounce<A extends unknown[]>(
  fn: (...args: A) => void,
  waitMs: number,
): DebouncedFunction<A> {
  if (!Number.isFinite(waitMs) || waitMs < 0) throw new Error('Enter a valid debounce delay.');
  let timer: ReturnType<typeof setTimeout> | undefined;

  const debounced = (...args: A) => {
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      fn(...args);
    }, waitMs);
  };
  debounced.cancel = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  };
  Object.defineProperty(debounced, 'pending', {
    get: () => timer !== undefined,
  });
  return debounced as DebouncedFunction<A>;
}
