import { get, update } from './storage';
import type { MediaState } from '../types';

/**
 * User blocklist, the video/reading equivalent of Pano Scrobbler's "block songs and artists"
 * feature. Pano can also skip and mute the track; this extension only controls what it records,
 * which is the part that matters for a watch log.
 *
 * Two lists, both plain substrings:
 * - `titles`: anything whose raw page title contains one of these is never scrobbled. "Trailer",
 *   "Behind the scenes", a specific show you watch at work.
 * - `sites`: origin patterns (as written, e.g. `*://*.example.com/*`) or bare hostnames.
 *
 * The check runs before the tracker, so a blocked page does not even open a session.
 */
export interface Blocklist {
  titles: string[];
  sites: string[];
}

export const EMPTY_BLOCKLIST: Blocklist = { titles: [], sites: [] };

export function parseBlocklist(raw: unknown): Blocklist {
  if (typeof raw !== 'object' || raw === null) return EMPTY_BLOCKLIST;
  const value = raw as Record<string, unknown>;
  return {
    titles: toStringList(value.titles),
    sites: toStringList(value.sites),
  };
}

/** Read the user's blocklist out of `settings.blocklist`; missing or malformed reads as empty. */
export async function blocklist(): Promise<Blocklist> {
  const settings = (await get('settings')) as Record<string, unknown> | undefined;
  return parseBlocklist(settings?.blocklist);
}

function toStringList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((entry): entry is string => typeof entry === 'string')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '');
}

/** Case-insensitive substring match on the page's raw title. */
export function titleBlocked(rawTitle: string, blocklist: Blocklist): boolean {
  const title = rawTitle.toLowerCase();
  return blocklist.titles.some((entry) => title.includes(entry.toLowerCase()));
}

/**
 * Site match: an entry may be a full match pattern (`*://*.example.com/*`) or a bare hostname
 * (`example.com`), which also covers its subdomains.
 */
export function siteBlocked(url: string, blocklist: Blocklist): boolean {
  let host = '';
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return false;
  }
  return blocklist.sites.some((entry) => {
    const site = entry.toLowerCase();
    const patternHost = /(?:\*|https?):\/\/([^/]+)\/?/.exec(site)?.[1] ?? site;
    const bare = patternHost.replace(/^\*\./, '').replace(/^\*$/, '');
    if (bare === '') return false;
    return host === bare || host.endsWith(`.${bare}`);
  });
}

/** True when this page must not be recorded at all. */
export function isBlocked(state: MediaState, blocklist: Blocklist): boolean {
  return titleBlocked(state.rawTitle, blocklist) || siteBlocked(state.url, blocklist);
}

/** One list per line, the shape the options text area edits. */
export function parseList(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');
}

export function formatList(list: readonly string[]): string {
  return list.join('\n');
}

/** Replace only the blocklist field, preserving unrelated settings. */
export async function saveBlocklist(blocklist: Blocklist): Promise<void> {
  await update('settings', (current) => ({ ...current, blocklist }));
}
