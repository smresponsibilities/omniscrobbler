import { browser } from 'wxt/browser';
import { CONTENT_SCRIPT_PATH, registerSite, unregisterSite } from './site-registration';
import { permissionPattern, normalizeCustomSitePattern, matchesSite } from './site-pattern';
export { originPattern, permissionPattern, normalizeCustomSitePattern } from './site-pattern';
import { lastReads } from './last-read';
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
  const scripts = await browser.scripting.getRegisteredContentScripts();
  return scripts.map((script) => script.id);
}

async function injectIntoOpenTabs(origin: string): Promise<void> {
  if (!browser.tabs?.query || !browser.scripting?.executeScript) return;
  try {
    const tabs = await browser.tabs.query({ url: origin });
    for (const tab of tabs) {
      if (tab.id === undefined || !tab.url || !matchesSite(origin, tab.url)) continue;
      await browser.scripting
        .executeScript({ target: { tabId: tab.id }, files: [CONTENT_SCRIPT_PATH] })
        .catch(() => {});
    }
  } catch {
    // Querying or injecting open tabs is best-effort; future loads still get registerSite().
  }
}

/**
 * Ask for host permission and only register the content script once it is granted.
 * Also injects immediately into already-open matching tabs so tracking starts without reload.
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
    for (const origin of origins) {
      if (!(await browser.permissions.contains({ origins: [origin] }))) return;
      await registerSite(origin);
      await injectIntoOpenTabs(origin);
    }
    enabled = true;
  });
  return enabled;
}

export interface GrantedSite {
  pattern: string;
  lastRead?: number;
}

/**
 * Every origin that is both host-permitted and actually registered; the management view
 * behind the options page. An origin missing either half is invisible by construction.
 */
export async function listGrantedSites(): Promise<GrantedSite[]> {
  const [permissions, scripts] = await Promise.all([browser.permissions.getAll(), trackedSites()]);
  const origins = new Set(permissions.origins ?? []);
  const stamps = await lastReads();
  const patterns = [...new Set(scripts.filter((id) => origins.has(id)))].sort();
  return patterns.map((pattern) => {
    let lastRead = stamps[pattern];
    for (const [observed, at] of Object.entries(stamps)) {
      // Content scripts stamp concrete origins; catalog grants can be wildcard origins.
      if (matchesSite(pattern, observed.replace(/\*$/, ''))) {
        lastRead = lastRead === undefined ? at : Math.max(lastRead, at);
      }
    }
    return { pattern, lastRead };
  });
}

/** Stop injecting on this origin, then drop the host permission. */
export async function disableSite(pattern: string): Promise<void> {
  const origin = permissionPattern(pattern);
  if (!origin) return;
  await withStorageLock(USER_SITE_LOCK, async () => {
    await unregisterSite(origin);
    await browser.permissions.remove({ origins: [origin] });
  });
}
