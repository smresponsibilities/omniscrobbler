import { browser } from 'wxt/browser';
import { get, set, update, withStorageLock } from './storage';
import { matchesSite, originPattern, permissionPattern } from './site-pattern';

export const CONTENT_SCRIPT_PATH = '/content-scripts/scrobbler.js' as const;
const INTENT = 'trackedSiteIntent';
const LOCK = 'site-registrations';
const RECOVERY = 'siteAccessRecovery';
// Revocation is an event, not merely a read of the current permission level. A browser
// can regrant a host before asynchronous reconciliation acquires its storage lock.
const pendingRevocations = new Set<string>();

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

/** Distinguish a missing browser registration from a grant that needs user consent. */
export async function siteRegistrationStatus(): Promise<{
  active: string[];
  needsRepair: string[];
}> {
  const [desired, registrations] = await Promise.all([
    intent(),
    browser.scripting.getRegisteredContentScripts(),
  ]);
  const registered = new Set(registrations.map((script) => script.id));
  const permitted = await Promise.all(desired.map((site) => granted(site)));
  const current = new Set(await intent());
  const enabled = desired.filter(
    (site, i) => permitted[i] && current.has(site) && !pendingRevocations.has(site),
  );
  return {
    active: enabled.filter((site) => registered.has(site)),
    needsRepair: enabled.filter((site) => !registered.has(site)),
  };
}

/** Report effective tracking, not a permission or a registration on its own. */
export async function authorizedRegisteredSites(): Promise<string[]> {
  return (await siteRegistrationStatus()).active;
}

/** Called only after a user grant; intent is independent of incidental API permissions. */
export function registerSite(origin: string): Promise<void> {
  return registerSites([origin]);
}

/** Activate the entire explicit selection only after every script and grant is ready. */
export async function registerSites(origins: readonly string[]): Promise<void> {
  const patterns = [...new Set(origins.map(permissionPattern))];
  if (patterns.some((pattern) => !pattern)) throw new Error('Invalid tracking origin');
  if (!patterns.length) return;
  await withStorageLock(LOCK, async () => {
    const previous = await intent();
    const checkGrants = async () => {
      for (const pattern of patterns) {
        if (pendingRevocations.has(pattern) || !(await granted(pattern)))
          throw new Error('Site permission not granted');
      }
    };
    await checkGrants();
    const registered = new Set(
      (await browser.scripting.getRegisteredContentScripts()).map((script) => script.id),
    );
    const created: string[] = [];
    try {
      for (const pattern of patterns) {
        if (registered.has(pattern)) continue;
        await register(pattern);
        created.push(pattern);
      }
      await checkGrants();
      await set(INTENT, [...new Set([...previous, ...patterns])]);
    } catch (error) {
      // Remove only scripts this attempt created. Leftover scripts never authorize tracking.
      for (const pattern of created) await unregister(pattern).catch(() => {});
      throw error;
    }
    // Recovery hints are secondary; a temporary read failure must not report a false denial.
    const recovery = await sitesNeedingAccess().catch(() => []);
    if (recovery.some((pattern) => patterns.includes(pattern))) {
      await set(
        RECOVERY,
        recovery.filter((pattern) => !patterns.includes(pattern)),
      ).catch(() => {});
    }
  });
}

export async function unregisterSite(origin: string): Promise<void> {
  const pattern = permissionPattern(origin);
  if (!pattern) return;
  await withStorageLock(LOCK, async () => {
    const remaining = (await intent()).filter((item) => item !== pattern);
    await set(INTENT, remaining);
    await pruneSessions([pattern], remaining);
    try {
      if (
        (await browser.scripting.getRegisteredContentScripts()).some(
          (script) => script.id === pattern,
        )
      ) {
        await unregister(pattern);
      }
    } finally {
      await forgetRecovery(pattern).catch(() => {});
    }
  });
}

async function pruneSessions(patterns: string[], stillAllowed: string[]): Promise<void> {
  if (!patterns.length) return;
  await update('sessions', (sessions) =>
    Object.fromEntries(
      Object.entries(sessions ?? {}).filter(
        ([, session]) =>
          !patterns.some((pattern) => matchesSite(pattern, session.url)) ||
          stillAllowed.some((pattern) => matchesSite(pattern, session.url)),
      ),
    ),
  );
}

export async function isTrackingAllowed(href: string): Promise<boolean> {
  try {
    const pattern = originPattern(href);
    const matching = (await intent()).filter(
      (site) => !pendingRevocations.has(site) && matchesSite(site, href),
    );
    if (!matching.length) return false;

    // Native unregistration does not remove a script already running in a
    // document. Require the same effective scope that the Sites view reports.
    const [scripts, originAllowed] = await Promise.all([
      browser.scripting.getRegisteredContentScripts({ ids: matching }),
      granted(pattern),
    ]);
    if (!originAllowed) return false;
    const registered = new Set(scripts.map((script) => script.id));
    const verified = await Promise.all(
      matching.map(
        async (site) => registered.has(site) && (site === pattern || (await granted(site))),
      ),
    );
    if (!verified.some(Boolean)) return false;

    // A different extension page can turn tracking off during either native lookup.
    const latest = new Set(await intent());
    return matching.some(
      (site, index) => verified[index] && latest.has(site) && !pendingRevocations.has(site),
    );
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

export async function reconcileSiteRegistrations(
  removedOrigins: readonly string[] = [],
): Promise<{ restored: string[]; total: number }> {
  for (const origin of removedOrigins) {
    const pattern = permissionPattern(origin);
    if (pattern) pendingRevocations.add(pattern);
  }
  const result = { restored: [] as string[], total: 0 };
  await withStorageLock(LOCK, async () => {
    const desired = await intent();
    const allowed: string[] = [];
    for (const pattern of desired) {
      if (!pendingRevocations.has(pattern) && (await granted(pattern))) allowed.push(pattern);
    }
    // Recheck notification markers after asynchronous lookups. Never infer intent
    // from legacy grants or scripts: older releases registered API origins.
    const observedRevocations = new Set(pendingRevocations);
    const effective = allowed.filter((pattern) => !observedRevocations.has(pattern));
    await set(INTENT, effective);
    for (const pattern of observedRevocations) pendingRevocations.delete(pattern);
    const revoked = desired.filter((pattern) => !effective.includes(pattern));
    // Stop durable progress first, independently of optional script cleanup.
    await pruneSessions(revoked, effective);
    const recovery = [...new Set([...(await sitesNeedingAccess()), ...revoked])].filter(
      (pattern) => !effective.includes(pattern),
    );
    await set(RECOVERY, recovery);
    const scripts = await browser.scripting.getRegisteredContentScripts();
    const registered = new Set(scripts.map((script) => script.id));
    const orphaned = [...registered].filter((id) => !effective.includes(id));
    await pruneSessions(orphaned.map(permissionPattern).filter(Boolean), effective);
    for (const id of orphaned) {
      try {
        await unregister(id);
        registered.delete(id);
      } catch {
        // An inert script is not tracking. Keep reconciling unrelated active sites.
      }
    }
    for (const pattern of effective) {
      if (registered.has(pattern)) continue;
      try {
        await register(pattern);
        registered.add(pattern);
        result.restored.push(pattern);
      } catch {
        // One unsupported site must not prevent other explicit registrations.
      }
    }
    result.total = effective.filter((pattern) => registered.has(pattern)).length;
  });
  return result;
}
