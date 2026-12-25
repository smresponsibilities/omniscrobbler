import { browser } from 'wxt/browser';
import { get, set, withStorageLock } from './storage';
import { permissionPattern } from './site-pattern';

const PREFIX = 'lastActivity:';

function validStamp(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

/** Record committed ordinary capture, never an unadmitted extractor read or stale reply. */
export async function recordSiteActivity(
  origin: string,
  at: number,
  stillAuthorized: () => Promise<boolean>,
): Promise<boolean> {
  if (!origin || !validStamp(at) || permissionPattern(origin) !== origin) return false;
  const key = PREFIX + origin;
  let authorized = false;
  await withStorageLock(key, async () => {
    const current = await get(key).catch(() => undefined);
    authorized = await stillAuthorized();
    if (authorized && (!validStamp(current) || current < at)) {
      // This advisory write must not hide a valid undo notice when storage is full.
      await set(key, at).catch(() => {});
    }
  });
  return authorized;
}

export async function lastSiteActivities(): Promise<Record<string, number>> {
  const all = await browser.storage.local.get(null);
  const stamps: Record<string, number> = {};
  for (const [key, value] of Object.entries(all)) {
    const origin = key.slice(PREFIX.length);
    if (
      key.startsWith(PREFIX) &&
      origin &&
      permissionPattern(origin) === origin &&
      validStamp(value)
    ) {
      stamps[origin] = value;
    }
  }
  return stamps;
}
