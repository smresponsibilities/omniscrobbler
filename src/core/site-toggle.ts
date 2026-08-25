import { browser } from 'wxt/browser';
import { registerSite, unregisterSite } from './site-registration';
import { lastReads } from './last-read';

/** `${protocol}//${hostname}/*`, the narrowest origin pattern that covers one site. */
export function originPattern(url: string): string {
  const parsed = new URL(url);
  // host (not hostname) keeps the port, so http://localhost:5173 stays distinct.
  return `${parsed.protocol}//${parsed.host}/*`;
}

export async function trackedSites(): Promise<string[]> {
  const scripts = await browser.scripting.getRegisteredContentScripts();
  return scripts.map((script) => script.id);
}

/**
 * Ask for host permission and only register the content script once it is granted.
 * Returns false when the user denies; nothing is registered in that case.
 */
export async function enableSite(originPattern: string): Promise<boolean> {
  const granted = await browser.permissions.request({ origins: [originPattern] });
  if (!granted) return false;
  // registerContentScripts throws on a duplicate id; a second enable is a no-op instead.
  if (!(await trackedSites()).includes(originPattern)) {
    await registerSite(originPattern);
  }
  return true;
}

export interface GrantedSite {
  pattern: string;
  lastRead?: number;
}

/**
 * Every origin that is both host-permitted and actually registered — the management view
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
export async function disableSite(originPattern: string): Promise<void> {
  await unregisterSite(originPattern);
  await browser.permissions.remove({ origins: [originPattern] });
}
