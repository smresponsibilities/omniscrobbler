import { get, update } from './storage';
import type { MediaState, ScrobbleEvent } from '../types';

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
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  return blocklist.sites.some((entry) => {
    if (entry.length > 8192) return false;
    const pattern = /^(\*|https?):\/\/([^/]+)(\/.*)?$/i.exec(entry);
    if (!pattern) {
      const host = entry.toLowerCase();
      return parsed.hostname === host || parsed.hostname.endsWith('.' + host);
    }
    const scheme = pattern[1]!.toLowerCase();
    if (
      scheme === '*'
        ? !['http:', 'https:'].includes(parsed.protocol)
        : parsed.protocol !== scheme + ':'
    )
      return false;
    const authority = pattern[2]!.toLowerCase();
    const wildcard = authority.startsWith('*.');
    const raw = wildcard ? authority.slice(2) : authority;
    let target: URL;
    try {
      target = new URL(parsed.protocol + '//' + raw);
    } catch {
      return false;
    }
    if (target.username || target.password) return false;
    if (
      wildcard
        ? parsed.hostname !== target.hostname && !parsed.hostname.endsWith('.' + target.hostname)
        : parsed.hostname !== target.hostname
    )
      return false;
    if (/(?:\]:|[^:]:)\d+$/.test(raw) && parsed.port !== target.port) return false;
    return globPath(pattern[3] ?? '/*', parsed.pathname);
  });
}

/** Match literal path characters and '*' without compiling user regexes. */
function globPath(pattern: string, value: string): boolean {
  let p = 0;
  let v = 0;
  let star = -1;
  let retry = 0;
  while (v < value.length) {
    if (pattern[p] === value[v]) {
      p++;
      v++;
    } else if (pattern[p] === '*') {
      star = p++;
      retry = v;
    } else if (star >= 0) {
      p = star + 1;
      v = ++retry;
    } else return false;
  }
  while (pattern[p] === '*') p++;
  return p === pattern.length;
}

/** True when this page must not be recorded at all. */
export function isBlocked(state: MediaState, blocklist: Blocklist): boolean {
  return titleBlocked(state.rawTitle, blocklist) || siteBlocked(state.url, blocklist);
}

export function eventBlocked(event: ScrobbleEvent, list: Blocklist): boolean {
  return (
    isBlocked(event.state, list) ||
    Boolean(event.resolved && titleBlocked(event.resolved.title, list))
  );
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

type BlocklistSaveResult = { saved: true; list: Blocklist } | { saved: false };

function sameLines(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((line, index) => line === b[index]);
}

/**
 * Apply reviewed drafts under the settings lock. Keep a separately edited list; do not
 * silently remove newly blocked items when another tab or the quick-block action changed
 * the same list since this editor loaded it.
 */
export async function saveBlocklist(
  base: Blocklist,
  draft: Blocklist,
): Promise<BlocklistSaveResult> {
  let result: BlocklistSaveResult = { saved: false };
  await update('settings', (settings) => {
    const current = parseBlocklist(settings?.blocklist);
    const next = { ...current };
    for (const key of ['titles', 'sites'] as const) {
      if (sameLines(draft[key], base[key])) continue;
      if (!sameLines(current[key], base[key]) && !sameLines(current[key], draft[key]))
        return settings ?? null;
      next[key] = draft[key];
    }
    result = { saved: true, list: next };
    if (sameLines(next.titles, current.titles) && sameLines(next.sites, current.sites))
      return settings ?? null;
    return { ...settings, blocklist: next };
  });
  return result;
}

/** Quick block uses the existing editable title list, preserving concurrent settings. */
export async function blockTitle(rawTitle: string): Promise<void> {
  const title = rawTitle.trim();
  if (!title || title.length > 500) throw new Error('Invalid blocked title');
  await update('settings', (settings) => {
    const list = parseBlocklist(settings?.blocklist);
    const titles = list.titles.some((entry) => entry.toLowerCase() === title.toLowerCase())
      ? list.titles
      : [...list.titles, title];
    return { ...settings, blocklist: { ...list, titles } };
  });
}
