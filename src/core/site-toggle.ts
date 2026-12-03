import { browser } from 'wxt/browser';
import { registerSite, unregisterSite } from './site-registration';
import { lastReads } from './last-read';

const CONTENT_SCRIPT_PATH = '/content-scripts/scrobbler.js' as const;

/** `${protocol}//${hostname}/*`, the narrowest origin pattern that covers one site. */
export function originPattern(url: string): string {
  const parsed = new URL(url);
  // host (not hostname) keeps the port, so http://localhost:5173 stays distinct.
  return `${parsed.protocol}//${parsed.host}/*`;
}

/**
 * Normalize a connector match pattern (such as `*://mangadex.org/chapter/*` or
 * `http://127.0.0.1:8123/*`) to an origin pattern (`*://mangadex.org/*`,
 * `http://127.0.0.1/*`) accepted by Chrome's `permissions.request` and `scripting` APIs.
 */
export function permissionPattern(pattern: string): string {
  const match = /^(\*|https?):\/\/([^/]+)(\/.*)?$/i.exec(pattern.trim());
  if (!match) return pattern;
  // Chrome match patterns forbid port numbers in the host part.
  const host = match[2]!.replace(/:\d+$/, '');
  return `${match[1]}://${host}/*`;
}

/**
 * Normalize a user-typed host, URL, or match pattern (e.g. `example.com`,
 * `http://127.0.0.1:8123/movie.html`, `*://*.site.com/*`) into an origin permission pattern.
 */
export function normalizeCustomSitePattern(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const candidate = /^(\*|https?):\/\//i.test(trimmed) ? trimmed : `*://${trimmed}`;
  if (!/^(\*|https?):\/\/[^/\s]+(\/.*)?$/i.test(candidate)) return null;
  return permissionPattern(candidate);
}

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
      if (tab.id === undefined) continue;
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
  const granted = await browser.permissions.request({ origins: [origin] });
  if (!granted) return false;
  // registerContentScripts throws on a duplicate id; a second enable is a no-op instead.
  if (!(await trackedSites()).includes(origin)) {
    await registerSite(origin);
  }
  await injectIntoOpenTabs(origin);
  return true;
}

/**
 * Request host permissions for multiple patterns in a single prompt and register all origins.
 */
export async function enableSites(patterns: readonly string[]): Promise<boolean> {
  const origins = [...new Set(patterns.map(permissionPattern))];
  if (origins.length === 0) return true;
  const granted = await browser.permissions.request({ origins });
  if (!granted) return false;
  const existing = new Set(await trackedSites());
  for (const origin of origins) {
    if (!existing.has(origin)) {
      await registerSite(origin);
      existing.add(origin);
    }
    await injectIntoOpenTabs(origin);
  }
  return true;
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
  return [...new Set(scripts.filter((id) => origins.has(id)))]
    .sort()
    .map((pattern) => ({ pattern, lastRead: stamps[pattern] }));
}

/** Stop injecting on this origin, then drop the host permission. */
export async function disableSite(pattern: string): Promise<void> {
  const origin = permissionPattern(pattern);
  try {
    await unregisterSite(origin);
  } catch {
    // Registration may already be gone after an extension reload.
  }
  await browser.permissions.remove({ origins: [origin] });
}
