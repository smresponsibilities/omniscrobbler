import { browser } from 'wxt/browser';
import {
  authorizedRegisteredSites,
  registerSites,
  restoreOpenSiteDocuments,
  siteRegistrationStatus,
  unregisterSite,
} from './site-registration';
import { permissionPattern, normalizeCustomSitePattern, matchesSite } from './site-pattern';
export { originPattern, permissionPattern, normalizeCustomSitePattern } from './site-pattern';
import { lastSiteActivities } from './site-activity';
import { withStorageLock } from './storage';

const USER_SITE_LOCK = 'site-user-operations';

/**
 * The `?grant=` query the popup writes before opening the options page (`options.html?grant=<pattern>#sites`).
 * Returns the normalized origin pattern, or null when the parameter is missing or unusable.
 */
export function buildGrantBannerPattern(search: string): string | null {
  const match = /[?&]grant=([^&]+)/.exec(search);
  if (!match?.[1]) return null;
  try {
    return normalizeCustomSitePattern(decodeURIComponent(match[1]));
  } catch {
    // Malformed percent-encoding in the query is not a permission to grant.
    return null;
  }
}

export async function trackedSites(): Promise<string[]> {
  return authorizedRegisteredSites();
}

/**
 * Ask for host permission and only register the content script once it is granted.
 * Also attempts to prime already-open matching tabs without blocking permission changes.
 * Returns false when the user denies; nothing is registered in that case.
 */
export async function enableSite(pattern: string): Promise<boolean> {
  const origin = permissionPattern(pattern);
  if (!origin) return false;
  return enableSites([origin]);
}

/**
 * Request host permissions for multiple patterns in a single prompt and register all origins.
 */
export async function enableSites(patterns: readonly string[]): Promise<boolean> {
  const origins = [...new Set(patterns.map(permissionPattern))];
  if (origins.some((origin) => !origin)) return false;
  if (origins.length === 0) return true;
  // Initiate the permission prompt in the user's click stack, then serialize the
  // complete registration/removal operation without taking the reconciliation lock twice.
  const permission = browser.permissions.request({ origins }).then(
    (granted) => granted,
    () => false,
  );
  let enabled = false;
  await withStorageLock(USER_SITE_LOCK, async () => {
    if (!(await permission)) return;
    for (const origin of origins)
      if (!(await browser.permissions.contains({ origins: [origin] }))) return;
    await registerSites(origins);
    enabled = true;
  });
  // The grant and explicit intent are durable. Do not retain the revocation lock while
  // a browser waits on already-open documents, and do not make later tabs wait for them.
  if (enabled) void restoreOpenSiteDocuments(origins);
  return enabled;
}

export interface GrantedSite {
  pattern: string;
  lastActivity?: number;
}

/**
 * Only explicit, host-permitted and actually registered sites are tracked here.
 */
export async function listGrantedSites(): Promise<GrantedSite[]> {
  return (await inspectSiteAccess()).sites;
}

export async function inspectSiteAccess(): Promise<{
  sites: GrantedSite[];
  needsRepair: string[];
}> {
  const [{ active, needsRepair }, stamps] = await Promise.all([
    siteRegistrationStatus(),
    lastSiteActivities(),
  ]);
  const sites = active.sort().map((pattern) => {
    let lastActivity = stamps[pattern];
    for (const [observed, at] of Object.entries(stamps)) {
      // The worker stamps concrete origins; catalog grants can be wildcard origins.
      if (matchesSite(pattern, observed.replace(/\*$/, ''))) {
        lastActivity = lastActivity === undefined ? at : Math.max(lastActivity, at);
      }
    }
    return { pattern, lastActivity };
  });
  return { sites, needsRepair };
}

/** Stop injecting on this origin, then drop the host permission. */
export async function disableSite(pattern: string): Promise<void> {
  const origin = permissionPattern(pattern);
  if (!origin) return;
  await withStorageLock(USER_SITE_LOCK, async () => {
    try {
      await unregisterSite(origin);
    } finally {
      // The user explicitly requested revocation even if native script cleanup fails.
      await browser.permissions.remove({ origins: [origin] });
    }
  });
}
