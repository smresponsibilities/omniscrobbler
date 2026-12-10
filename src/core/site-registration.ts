import { browser } from 'wxt/browser';
import { get, set, update, withStorageLock } from './storage';
import { matchesSite, originPattern, permissionPattern } from './site-pattern';

export const CONTENT_SCRIPT_PATH = '/content-scripts/scrobbler.js' as const;
const INTENT = 'trackedSiteIntent';
const LOCK = 'site-registrations';
const RECOVERY = 'siteAccessRecovery';

async function intent(): Promise<string[]> {
  const raw = await get(INTENT);
  return Array.isArray(raw)
    ? [
        ...new Set(
          raw
            .filter((item): item is string => typeof item === 'string')
            .map(permissionPattern)
            .filter(Boolean),
        ),
      ]
    : [];
}

/** Historical missing permissions are suggestions only; they never authorize tracking. */
export async function sitesNeedingAccess(): Promise<string[]> {
  const raw = await get(RECOVERY);
  return Array.isArray(raw)
    ? [
        ...new Set(
          raw
            .filter((item): item is string => typeof item === 'string')
            .map(permissionPattern)
            .filter(Boolean),
        ),
      ]
    : [];
}

async function forgetRecovery(pattern: string): Promise<void> {
  const previous = await sitesNeedingAccess();
  if (previous.includes(pattern)) {
    await set(
      RECOVERY,
      previous.filter((item) => item !== pattern),
    );
  }
}

async function granted(pattern: string): Promise<boolean> {
  // An unavailable permission API is not proof of revocation. Reconciliation
  // must leave intent untouched until every permission lookup succeeds.
  return browser.permissions.contains({ origins: [pattern] });
}

async function register(pattern: string): Promise<void> {
  await browser.scripting.registerContentScripts([
    {
      id: pattern,
      matches: [pattern],
      js: [CONTENT_SCRIPT_PATH.slice(1)],
      runAt: 'document_idle',
      persistAcrossSessions: true,
    },
  ]);
}

async function unregister(pattern: string): Promise<void> {
  try {
    await browser.scripting.unregisterContentScripts({ ids: [pattern] });
  } catch (error) {
    if (
      (await browser.scripting.getRegisteredContentScripts()).some(
        (script) => script.id === pattern,
      )
    ) {
      throw error;
    }
  }
}

/** Called only after a user grant; intent is independent of incidental API permissions. */
export async function registerSite(origin: string): Promise<void> {
  const pattern = permissionPattern(origin);
  if (!pattern) throw new Error('Invalid tracking origin');
  await withStorageLock(LOCK, async () => {
    if (!(await granted(pattern))) throw new Error('Site permission not granted');
    await set(INTENT, [...new Set([...(await intent()), pattern])]);
    if (
      !(await browser.scripting.getRegisteredContentScripts()).some(
        (script) => script.id === pattern,
      )
    ) {
      await register(pattern);
    }
    await forgetRecovery(pattern);
  });
}

export async function unregisterSite(origin: string): Promise<void> {
  const pattern = permissionPattern(origin);
  if (!pattern) return;
  await withStorageLock(LOCK, async () => {
    await set(
      INTENT,
      (await intent()).filter((item) => item !== pattern),
    );
    if (
      (await browser.scripting.getRegisteredContentScripts()).some(
        (script) => script.id === pattern,
      )
    ) {
      await unregister(pattern);
    }
    await forgetRecovery(pattern);
    await pruneSessions([pattern]);
  });
}

async function pruneSessions(patterns: string[]): Promise<void> {
  if (!patterns.length) return;
  await update('sessions', (sessions) =>
    Object.fromEntries(
      Object.entries(sessions ?? {}).filter(
        ([, session]) => !patterns.some((pattern) => matchesSite(pattern, session.url)),
      ),
    ),
  );
}

export async function isTrackingAllowed(href: string): Promise<boolean> {
  try {
    const pattern = originPattern(href);
    return (await intent()).some((site) => matchesSite(site, href)) && (await granted(pattern));
  } catch {
    return false;
  }
}

/** Re-run the guarded content entry point on an authorized MangaDex chapter transition.
 * A route change can occur after a verification document or a missed idle injection.
 * Never grant access here or inject into unrelated destinations.
 */
export async function recoverMangaDexReader(tabId: number, href: string): Promise<void> {
  try {
    const url = new URL(href);
    if (
      url.origin !== 'https://mangadex.org' ||
      url.username ||
      url.password ||
      !/^\/chapter\/[0-9a-f-]{36}(?:\/|$)/i.test(url.pathname)
    )
      return;
    if (!(await isTrackingAllowed(href))) return;
    const tab = await browser.tabs.get(tabId);
    if (tab.url !== href || !(await isTrackingAllowed(href))) return;
    await browser.scripting.executeScript({ target: { tabId }, files: [CONTENT_SCRIPT_PATH] });
  } catch {
    // A closed tab, missing grant or new navigation is not a reason to broaden access.
  }
}

export async function logRegisteredSites(): Promise<void> {
  const scripts = await browser.scripting.getRegisteredContentScripts();
  console.log(`[omniscrobbler] ${scripts.length} registered site(s)`);
}

export async function reconcileSiteRegistrations(): Promise<{ restored: string[]; total: number }> {
  const result = { restored: [] as string[], total: 0 };
  await withStorageLock(LOCK, async () => {
    const desired = await intent();
    const allowed: string[] = [];
    for (const pattern of desired) {
      if (await granted(pattern)) allowed.push(pattern);
    }
    // Never infer intent from legacy grants or scripts: older releases registered API origins.
    await set(INTENT, allowed);
    const scripts = await browser.scripting.getRegisteredContentScripts();
    const registered = new Set(scripts.map((script) => script.id));
    const revoked = desired.filter((pattern) => !allowed.includes(pattern));
    const recovery = [...new Set([...(await sitesNeedingAccess()), ...revoked])].filter(
      (pattern) => !allowed.includes(pattern),
    );
    await set(RECOVERY, recovery);
    for (const id of registered) {
      if (allowed.includes(id)) continue;
      await unregister(id);
      registered.delete(id);
      const pattern = permissionPattern(id);
      if (pattern) revoked.push(pattern);
    }
    await pruneSessions(revoked);
    for (const pattern of allowed) {
      if (registered.has(pattern)) continue;
      try {
        await register(pattern);
        registered.add(pattern);
        result.restored.push(pattern);
      } catch {
        // One unsupported site must not prevent other explicit registrations.
      }
    }
    result.total = registered.size;
  });
  return result;
}
