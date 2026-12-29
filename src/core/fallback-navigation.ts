const MAX_GENERATION = 1_000_000_000;

/** Native Navigation/History observation only. Never patch page history or relay an excluded URL. */
export function createFallbackNavigation(
  initialHref: string,
  wake: () => void,
  enqueue: (callback: () => void) => void = queueMicrotask,
) {
  let href = initialHref;
  let generation = 0;
  let lifecycle = 0;
  let active = true;
  let disposed = false;
  let pending = false;

  return {
    observe(nextHref: string, entryChanged = false): boolean {
      if (!active || disposed || (nextHref === href && !entryChanged)) return false;
      href = nextHref;
      generation++;
      if (!pending) {
        pending = true;
        const scheduled = lifecycle;
        enqueue(() => {
          if (scheduled !== lifecycle || !active || disposed) return;
          pending = false;
          wake();
        });
      }
      return true;
    },
    sample(currentHref: string): number | undefined {
      return active && !disposed && currentHref === href && generation <= MAX_GENERATION
        ? generation
        : undefined;
    },
    suspend() {
      active = false;
      pending = false;
      lifecycle++;
    },
    resume(nextHref: string) {
      if (disposed) return;
      href = nextHref;
      generation++;
      active = true;
      pending = false;
      lifecycle++;
    },
    dispose() {
      disposed = true;
      active = false;
      pending = false;
      lifecycle++;
    },
  };
}

/** A worker accepts only this attested document's newest sampled navigation epoch. */
export function createFallbackEpochFence() {
  let current: { generation: number; interruptedAt: number } | undefined;
  return {
    accept(raw: unknown, observedAt: number) {
      if (
        typeof raw !== 'number' ||
        !Number.isSafeInteger(raw) ||
        raw < 0 ||
        raw > MAX_GENERATION ||
        !Number.isSafeInteger(observedAt) ||
        observedAt < 0 ||
        (current && raw < current.generation)
      )
        return undefined;
      if (!current || raw > current.generation) {
        current = {
          generation: raw,
          interruptedAt: Math.max(observedAt, current?.interruptedAt ?? 0),
        };
      }
      const accepted = current;
      return { interruptedAt: accepted.interruptedAt, unchanged: () => current === accepted };
    },
  };
}
