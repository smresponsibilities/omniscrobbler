import { browser } from 'wxt/browser';
import { get, update } from './storage';
import { podcastFeedPermissionPattern, podcastFeedUrl } from './podcast-feeds';

const HOST_ACCESS_KEY = 'podcast-feed-host-access:v1';
type Decision = 'approved' | 'denied';

export function podcastAccessScope(url: string, firefox: boolean): string {
  return firefox ? podcastFeedPermissionPattern(url) : podcastFeedUrl(url).origin + '/*';
}

export class PodcastHostAccessRequired extends Error {
  constructor() {
    super('Allow this feed host before fetching its episodes.');
  }
}

/** Call on the user gesture; recording approval never performs a feed request. */
export async function requestPodcastAccess(
  urls: readonly string[],
  firefox: boolean,
): Promise<boolean> {
  const scopes = [...new Set(urls.map((url) => podcastAccessScope(url, firefox)))];
  if (!scopes.length) return false;
  let approved = false;
  try {
    approved = await browser.permissions.request({ origins: scopes });
  } finally {
    await update(HOST_ACCESS_KEY, (stored) => {
      const decisions = readDecisions(stored);
      for (const scope of scopes) decisions[scope] = approved ? 'approved' : 'denied';
      return decisions;
    });
  }
  return approved;
}

function readDecisions(raw: unknown): Record<string, Decision> {
  if (raw === undefined) return {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new PodcastHostAccessRequired();
  const values = Object.entries(raw);
  if (values.some(([, value]) => value !== 'approved' && value !== 'denied'))
    throw new PodcastHostAccessRequired();
  return Object.fromEntries(values);
}

/** An explicit denial or later revocation takes precedence over ordinary public CORS access. */
export async function assertPodcastAccess(url: string, firefox: boolean): Promise<void> {
  const scope = podcastAccessScope(url, firefox);
  const decision = readDecisions(await get(HOST_ACCESS_KEY))[scope];
  // An explicit Add/Import can use ordinary CORS on a public feed if the user has
  // never used the optional browser grant for that host.
  if (decision === undefined) return;
  if (decision !== 'approved' || !(await browser.permissions.contains({ origins: [scope] })))
    throw new PodcastHostAccessRequired();
}
