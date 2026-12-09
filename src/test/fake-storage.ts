type Area = 'local' | 'sync' | 'session';
type Changes = Record<string, { oldValue?: unknown; newValue?: unknown }>;
type Listener = (changes: Changes, area: string) => void;
type Keys = string | string[] | Record<string, unknown> | null | undefined;

/** Test-only serialization boundary. Maps may be supplied for fixture setup and inspection. */
export function fakeStorage(
  local = new Map<string, unknown>(),
  options: {
    session?: Map<string, unknown>;
    listeners?: Set<Listener>;
    beforeSet?: (entries: Record<string, unknown>) => void;
  } = {},
) {
  const listeners = options.listeners ?? new Set<Listener>();
  function emit(changes: Changes, area: Area) {
    if (!Object.keys(changes).length) return;
    // Snapshot: subscription changes during dispatch must not alter this notification.
    for (const listener of Array.from(listeners)) listener(structuredClone(changes), area);
  }

  function storageArea(store: Map<string, unknown>, area: Area) {
    return {
      async get(keys?: Keys): Promise<Record<string, unknown>> {
        if (keys == null) return structuredClone(Object.fromEntries(store));
        const defaults = typeof keys === 'object' && !Array.isArray(keys) ? keys : {};
        const names =
          typeof keys === 'string' ? [keys] : Array.isArray(keys) ? keys : Object.keys(keys);
        return structuredClone(
          Object.fromEntries(
            names
              .filter((key) => store.has(key) || Object.hasOwn(defaults, key))
              .map((key) => [key, store.has(key) ? store.get(key) : defaults[key]]),
          ),
        );
      },
      async set(entries: Record<string, unknown>): Promise<void> {
        if (area === 'local') options.beforeSet?.(entries);
        const values = structuredClone(entries);
        const changes: Changes = {};
        for (const [key, value] of Object.entries(values)) {
          const old = store.has(key) ? { oldValue: store.get(key) } : {};
          Object.defineProperty(changes, key, {
            value: { ...old, newValue: value },
            enumerable: true,
          });
          store.set(key, value);
        }
        emit(changes, area);
      },
      async remove(keys: string | string[]): Promise<void> {
        const changes: Changes = {};
        for (const key of typeof keys === 'string' ? [keys] : keys) {
          if (!store.has(key)) continue;
          Object.defineProperty(changes, key, {
            value: { oldValue: store.get(key) },
            enumerable: true,
          });
          store.delete(key);
        }
        emit(changes, area);
      },
      async clear(): Promise<void> {
        await this.remove([...store.keys()]);
      },
    };
  }

  return {
    local: storageArea(local, 'local'),
    sync: storageArea(new Map(), 'sync'),
    session: storageArea(options.session ?? new Map(), 'session'),
    onChanged: {
      addListener: (listener: Listener) => {
        listeners.add(listener);
      },
      removeListener: (listener: Listener) => {
        listeners.delete(listener);
      },
      hasListener: (listener: Listener) => listeners.has(listener),
    },
  };
}
