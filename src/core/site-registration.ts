import { browser, type Browser } from 'wxt/browser';
import { get, set, update, withStorageLock } from './storage';
import { CUSTOM_VIDEO_KEY, FALLBACK_AUDIO_KIND } from './fallback-audio';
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

/** Dismiss a historical suggestion, not an active browser permission or site intent. */
export async function forgetLostSiteAccess(origin: string): Promise<void> {
  const pattern = permissionPattern(origin);
  if (!pattern) return;
  await withStorageLock(LOCK, async () => forgetRecovery(pattern));
}

async function granted(pattern: string): Promise<boolean> {
  // An unavailable permission API is not proof of revocation. Reconciliation
  // must leave intent untouched until every permission lookup succeeds.
  return browser.permissions.contains({ origins: [pattern] });
}

type RegisteredScript = Browser.scripting.RegisteredContentScript;

/** A native ID labels a definition; it is not evidence that the definition still tracks this scope. */
function exactRegistration(script: RegisteredScript | undefined, pattern: string): boolean {
  return (
    !!script &&
    script.id === pattern &&
    script.matches?.length === 1 &&
    script.matches[0] === pattern &&
    script.js?.length === 1 &&
    (script.js[0] === CONTENT_SCRIPT_PATH || script.js[0] === CONTENT_SCRIPT_PATH.slice(1)) &&
    !script.css?.length &&
    !script.excludeMatches?.length &&
    (script.runAt === undefined || script.runAt === 'document_idle') &&
    (script.world === undefined || script.world === 'ISOLATED') &&
    script.persistAcrossSessions !== false &&
    script.allFrames !== true &&
    script.matchOriginAsFallback !== true
  );
}

function scriptIndex(scripts: RegisteredScript[]): Map<string, RegisteredScript> {
  return new Map(scripts.map((script) => [script.id, script]));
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
  const registered = scriptIndex(registrations);
  const permitted = await Promise.all(desired.map((site) => granted(site)));
  const current = new Set(await intent());
  const enabled = desired.filter(
    (site, i) => permitted[i] && current.has(site) && !pendingRevocations.has(site),
  );
  return {
    active: enabled.filter((site) => exactRegistration(registered.get(site), site)),
    needsRepair: enabled.filter((site) => !exactRegistration(registered.get(site), site)),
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
    const registered = scriptIndex(await browser.scripting.getRegisteredContentScripts());
    const replacing = patterns.filter(
      (pattern) => registered.has(pattern) && !exactRegistration(registered.get(pattern), pattern),
    );
    if (replacing.length) {
      const exactPeers = previous.filter((site) => exactRegistration(registered.get(site), site));
      const verified = await Promise.all(
        exactPeers.map(async (site) => (await granted(site)) && !pendingRevocations.has(site)),
      );
      await pruneSessions(
        replacing,
        exactPeers.filter((_, i) => verified[i]),
      );
    }
    const created: string[] = [];
    try {
      for (const pattern of patterns) {
        const previousScript = registered.get(pattern);
        if (exactRegistration(previousScript, pattern)) continue;
        if (previousScript) {
          await unregister(pattern);
          await checkGrants();
        }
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
    await discardFallbackAudio([pattern]);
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

async function discardFallbackAudio(patterns: string[]): Promise<void> {
  if (!patterns.length) return;
  await update(CUSTOM_VIDEO_KEY, (raw) => {
    if (!Array.isArray(raw)) return raw;
    const kept = raw.filter((candidate) => {
      if (candidate?.kind !== FALLBACK_AUDIO_KIND || typeof candidate?.origin !== 'string')
        return true;
      try {
        return !patterns.includes(originPattern(candidate.origin));
      } catch {
        return true;
      }
    });
    return kept.length === raw.length ? raw : kept;
  });
}

/** Serialize explicit fallback consent with registration writes and native revocation cleanup. */
export function withExactTrackingAccess<T>(href: string, write: () => Promise<T>): Promise<T> {
  return withStorageLock(LOCK, async () => {
    if (!(await isTrackingAllowed(href, true)))
      throw new Error('Exact tracked site access is required for an audio fallback.');
    return write();
  });
}

export async function isTrackingAllowed(href: string, exact = false): Promise<boolean> {
  try {
    const pattern = originPattern(href);
    const matching = (await intent()).filter(
      (site) =>
        (!exact || site === pattern) && !pendingRevocations.has(site) && matchesSite(site, href),
    );
    if (!matching.length) return false;

    // Native unregistration does not remove a script already running in a
    // document. Require the same effective scope that the Sites view reports.
    const [scripts, originAllowed] = await Promise.all([
      browser.scripting.getRegisteredContentScripts({ ids: matching }),
      granted(pattern),
    ]);
    if (!originAllowed) return false;
    const registered = scriptIndex(scripts);
    const verified = await Promise.all(
      matching.map(
        async (site) =>
          exactRegistration(registered.get(site), site) &&
          (site === pattern || (await granted(site))),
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

type OpenTabOutcome =
  | 'attempt'
  | 'no-scopes'
  | 'query-empty'
  | 'query-results'
  | 'query-unavailable'
  | 'recheck'
  | 'scope-no-longer-authorized'
  | 'tab-out-of-scope'
  | 'tab-matched'
  | 'tab-unstable'
  | 'injection-attempt'
  | 'injection-resolved'
  | 'injection-empty-result'
  | 'injection-result-error'
  | 'injection-host-permission'
  | 'injection-rejected';

function noteOpenTabOutcome(outcome: OpenTabOutcome): void {
  // Only the extension settings document can observe the fixed outcome. Do not
  // expose it to external pages, store it, or attach any tab or exception data.
  if (
    typeof document !== 'undefined' &&
    (globalThis.location?.protocol === 'moz-extension:' ||
      globalThis.location?.protocol === 'chrome-extension:')
  ) {
    document.dispatchEvent(new CustomEvent('omniscrobbler-open-tab-outcome', { detail: outcome }));
  }
}

function noteOpenTabFailure(error: unknown): void {
  const message = error instanceof Error ? error.message : '';
  noteOpenTabOutcome(
    /(?:missing host permission|cannot access (?:the )?(?:page|contents of))/i.test(message)
      ? 'injection-host-permission'
      : 'injection-rejected',
  );
}

/** Restore an already approved, unchanged document after an explicit enable or extension update. */
export async function restoreOpenSiteDocuments(origins: readonly string[]): Promise<void> {
  noteOpenTabOutcome('attempt');
  const scopes = [...new Set(origins.map(permissionPattern).filter(Boolean))];
  if (!scopes.length || !browser.tabs?.query || !browser.tabs.get) {
    noteOpenTabOutcome(!scopes.length ? 'no-scopes' : 'query-unavailable');
    return;
  }
  try {
    let activeScopes = scopes;
    let tabs = await browser.tabs.query({ url: activeScopes });
    noteOpenTabOutcome(tabs.length ? 'query-results' : 'query-empty');
    if (!tabs.length) {
      // Firefox may not expose a just-granted tab in the first native query. Use
      // the async native registration/grant check before one bounded recheck of
      // the still-authorized subset, never widening the scope or retrying an injection.
      const authorized = new Set(await authorizedRegisteredSites());
      activeScopes = scopes.filter((scope) => authorized.has(scope));
      if (!activeScopes.length) {
        noteOpenTabOutcome('scope-no-longer-authorized');
        return;
      }
      noteOpenTabOutcome('recheck');
      tabs = await browser.tabs.query({ url: activeScopes });
      noteOpenTabOutcome(tabs.length ? 'query-results' : 'query-empty');
    }
    await Promise.all(
      tabs.map(async (tab) => {
        const { id, url } = tab;
        if (
          id === undefined ||
          !url ||
          tab.incognito ||
          !activeScopes.some((site) => matchesSite(site, url))
        ) {
          noteOpenTabOutcome('tab-out-of-scope');
          return;
        }
        noteOpenTabOutcome('tab-matched');
        if (!(await isTrackingAllowed(url))) {
          noteOpenTabOutcome('scope-no-longer-authorized');
          return;
        }
        const current = await browser.tabs.get(id).catch(() => undefined);
        if (
          !current ||
          current.url !== url ||
          current.status === 'loading' ||
          current.discarded ||
          current.incognito ||
          (current.pendingUrl !== undefined && current.pendingUrl !== url)
        ) {
          noteOpenTabOutcome('tab-unstable');
          return;
        }
        if (!(await isTrackingAllowed(url))) {
          noteOpenTabOutcome('scope-no-longer-authorized');
          return;
        }
        // A suspended frame must not hold up other tabs or the consent operation.
        // Both the native host grant and the content/worker gates still apply.
        noteOpenTabOutcome('injection-attempt');
        void browser.scripting
          .executeScript({ target: { tabId: id }, files: [CONTENT_SCRIPT_PATH] })
          .then((results) => {
            noteOpenTabOutcome(
              !results?.length
                ? 'injection-empty-result'
                : results.some((row) => 'error' in row && row.error != null)
                  ? 'injection-result-error'
                  : 'injection-resolved',
            );
          }, noteOpenTabFailure);
      }),
    );
  } catch {
    noteOpenTabOutcome('query-unavailable');
    // Currently unavailable tabs still gain their normal document_idle script on load.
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
    if (tab.incognito || tab.url !== href || !(await isTrackingAllowed(href))) return;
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
    await discardFallbackAudio([...new Set([...revoked, ...observedRevocations])]);
    // Stop durable progress first, independently of optional script cleanup.
    await pruneSessions(revoked, effective);
    const recovery = [...new Set([...(await sitesNeedingAccess()), ...revoked])].filter(
      (pattern) => !effective.includes(pattern),
    );
    await set(RECOVERY, recovery);
    const registered = scriptIndex(await browser.scripting.getRegisteredContentScripts());
    const ready = new Set(
      effective.filter((site) => exactRegistration(registered.get(site), site)),
    );
    const malformed = effective.filter((site) => registered.has(site) && !ready.has(site));
    // A drifted registration is not a valid reason to retain a live checkpoint. An
    // independent overlapping and verified registration can still preserve it.
    await pruneSessions(malformed, [...ready]);
    const orphaned = [...registered.keys()].filter((id) => !effective.includes(id));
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
      if (ready.has(pattern)) continue;
      try {
        if (registered.has(pattern)) {
          await unregister(pattern);
          if (pendingRevocations.has(pattern) || !(await granted(pattern))) continue;
        }
        await register(pattern);
        ready.add(pattern);
        result.restored.push(pattern);
      } catch {
        // An unsuccessful replacement stays disabled without masking other sites.
      }
    }
    result.total = ready.size;
  });
  return result;
}
