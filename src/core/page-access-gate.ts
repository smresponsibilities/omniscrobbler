import { matchesSite, permissionPattern } from './site-pattern';

/** UI-only fence: the worker still checks actual host permission and capture authorization. */
export function createPageAccessGate() {
  let allowed = false;
  let epoch = 0;
  return {
    get allowed() {
      return allowed;
    },
    get epoch() {
      return epoch;
    },
    update(intent: unknown, href: string): boolean {
      const next =
        Array.isArray(intent) &&
        intent.some(
          (item) => typeof item === 'string' && matchesSite(permissionPattern(item), href),
        );
      if (next === allowed) return false;
      allowed = next;
      epoch++;
      return true;
    },
    accepts(snapshot: number): boolean {
      return allowed && snapshot === epoch;
    },
  };
}
