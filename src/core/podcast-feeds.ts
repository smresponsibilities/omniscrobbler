import { fetchAndConsumeWithTimeout } from './net';
import { originPattern } from './site-pattern';
import { get, set, update, withStorageLock } from './storage';

export const PODCAST_FEEDS_KEY = 'podcast-feeds:v1';
export const PODCAST_FEED_LIMIT = 25;
export const PODCAST_EPISODE_LIMIT = 200;
export const PODCAST_SEGMENT_LIMIT = 100;
export const PODCAST_MAX_SECONDS = 31536000;
export const PODCAST_FEED_BYTES = 1024 * 1024;
export const OPML_IMPORT_BYTES = 1024 * 1024;
// The durable limit applies to compact stored JSON. Earlier native downloads used
// pretty JSON; thousands of short segment objects can triple the wire size.
export const PODCAST_RESTORE_BYTES = 4 * 1024 * 1024;
export const PODCAST_RESTORE_TOO_LARGE = 'Podcast progress export exceeds 4 MiB.';

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export interface PodcastSegment {
  start: number;
  end: number;
}
export interface PodcastEpisode {
  guid: string;
  title: string;
  positionSeconds: number;
  segments: PodcastSegment[];
  finished: boolean;
  finishedAt?: number;
  updatedAt: number;
}
export interface PodcastFeed {
  id: string;
  url: string;
  title: string;
  episodes: PodcastEpisode[];
  updatedAt: number;
}
export interface PodcastFeedState {
  version: 1;
  feeds: PodcastFeed[];
}
export interface PodcastEpisodeSeed {
  guid: string;
  title: string;
}
export interface ParsedPodcastFeed {
  title: string;
  episodes: PodcastEpisodeSeed[];
  truncated: boolean;
}

export function podcastFeedUrl(raw: string): URL {
  if (typeof raw !== 'string') throw new Error('Enter a valid podcast feed URL.');
  const value = raw.trim();
  if (!value || value.length > 2000) throw new Error('Enter a valid podcast feed URL.');
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('Enter a valid podcast feed URL.');
  }
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.hash ||
    url.href.length > 2000
  )
    throw new Error('Enter a valid podcast feed URL.');
  return url;
}

/** Firefox can acknowledge a port-bearing permission without granting fetch access. */
export function podcastFeedPermissionPattern(raw: string): string {
  return originPattern(podcastFeedUrl(raw).href);
}

function elementName(element: Element): string {
  return (element.localName || element.tagName || '').toLowerCase();
}

function child(element: Element, name: string): Element | undefined {
  for (const item of Array.from(element.children)) {
    if (elementName(item) === name) return item;
  }
  return undefined;
}

function descendants(root: Element): Element[] {
  const found: Element[] = [];
  const stack = Array.from(root.children).reverse();
  while (stack.length) {
    const element = stack.pop()!;
    found.push(element);
    const children = Array.from(element.children);
    for (let index = children.length - 1; index >= 0; index--) stack.push(children[index]!);
  }
  return found;
}

function text(element: Element | undefined, name: string): string {
  return (element ? (child(element, name)?.textContent ?? '') : '').trim();
}

export function parsePodcastFeed(xml: string): ParsedPodcastFeed {
  if (typeof xml !== 'string' || !xml.trim()) throw new Error('Podcast feed is empty.');
  if (new TextEncoder().encode(xml).length > PODCAST_FEED_BYTES)
    throw new Error('Podcast feed is too large.');
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error('Invalid podcast feed XML.');
  const root = doc.documentElement;
  if (!root || elementName(root) !== 'rss') throw new Error('Unsupported podcast feed.');
  const channel = child(root, 'channel');
  if (!channel) throw new Error('Podcast feed channel missing.');
  const title = text(channel, 'title');
  if (!title || title.length > 200) throw new Error('Podcast feed title missing.');
  const items = Array.from(channel.children).filter((item) => elementName(item) === 'item');
  const episodes: PodcastEpisodeSeed[] = [];
  const seen = new Set<string>();
  for (const item of items.slice(0, PODCAST_EPISODE_LIMIT)) {
    const guid = text(item, 'guid');
    const episodeTitle = text(item, 'title');
    if (!guid || guid.length > 1000 || !episodeTitle || episodeTitle.length > 500 || seen.has(guid))
      continue;
    seen.add(guid);
    episodes.push({ guid, title: episodeTitle });
  }
  if (!episodes.length) throw new Error('Podcast feed has no episode GUIDs.');
  return { title, episodes, truncated: items.length > PODCAST_EPISODE_LIMIT };
}

export interface PodcastFetchDeps {
  fetchImpl?: (url: string | URL, init?: RequestInit) => Promise<Response>;
}
export async function fetchPodcastFeed(
  rawUrl: string,
  deps: PodcastFetchDeps = {},
): Promise<ParsedPodcastFeed> {
  const url = podcastFeedUrl(rawUrl);
  try {
    return await fetchAndConsumeWithTimeout(
      deps.fetchImpl ?? fetch,
      url,
      {
        headers: { Accept: 'application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.1' },
      },
      15_000,
      async (response) => {
        if (!response.ok) throw new Error('Podcast feed request failed.');
        const length = Number(response.headers.get('Content-Length'));
        if (Number.isFinite(length) && length > PODCAST_FEED_BYTES)
          throw new Error('Podcast feed is too large.');
        const xml = await response.text();
        return parsePodcastFeed(xml);
      },
    );
  } catch (error) {
    // This request has no caller cancellation; only its deadline can abort it.
    // Present a feed-specific message rather than a transport or browser error.
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new Error('Podcast feed timed out. Try again.', { cause: error });
    }
    throw error;
  }
}

export interface OpmlPreview {
  urls: string[];
  duplicates: number;
  malformed: number;
  limitSkipped: number;
}

export function previewOpmlImport(data: PodcastFeedState, xml: string): OpmlPreview {
  const state = podcastFeedState(data);
  if (typeof xml !== 'string' || !xml.trim()) throw new Error('OPML file is empty.');
  if (new TextEncoder().encode(xml).length > OPML_IMPORT_BYTES)
    throw new Error('OPML file is too large.');
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error('Invalid OPML file.');
  const root = doc.documentElement;
  if (!root || elementName(root) !== 'opml' || !child(root, 'body'))
    throw new Error('Unsupported OPML file.');
  const urls: string[] = [];
  const seen = new Set<string>();
  let duplicates = 0;
  let malformed = 0;
  for (const element of descendants(root)) {
    if (elementName(element) !== 'outline') continue;
    const raw = element.getAttribute('xmlUrl') ?? element.getAttribute('xmlurl');
    if (raw === null) continue;
    let url: URL;
    try {
      url = podcastFeedUrl(raw);
    } catch {
      malformed++;
      continue;
    }
    if (seen.has(url.href)) {
      duplicates++;
      continue;
    }
    seen.add(url.href);
    urls.push(url.href);
  }
  const existing = new Set(state.feeds.map((feed) => feed.url));
  const capacity = Math.max(0, PODCAST_FEED_LIMIT - state.feeds.length);
  const selected: string[] = [];
  let limitSkipped = 0;
  for (const url of urls) {
    if (existing.has(url)) {
      duplicates++;
      continue;
    }
    if (selected.length >= capacity) {
      limitSkipped++;
      continue;
    }
    selected.push(url);
  }
  return { urls: selected, duplicates, malformed, limitSkipped };
}

function storedText(value: unknown, max: number): value is string {
  return (
    typeof value === 'string' && !!value.trim() && value === value.trim() && value.length <= max
  );
}

function secondsValue(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= 0 &&
    value <= PODCAST_MAX_SECONDS
  );
}

export function podcastFeedState(raw: unknown): PodcastFeedState {
  if (raw === undefined || raw === null) return { version: 1, feeds: [] };
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Invalid podcast feed data.');
  const value = raw as Partial<PodcastFeedState>;
  if (value.version !== 1 || !Array.isArray(value.feeds) || value.feeds.length > PODCAST_FEED_LIMIT)
    throw new Error('Invalid podcast feed data.');
  const feedIds = new Set<string>();
  const feedUrls = new Set<string>();
  for (const feed of value.feeds) {
    if (
      !feed ||
      typeof feed !== 'object' ||
      typeof feed.id !== 'string' ||
      !UUID.test(feed.id) ||
      feedIds.has(feed.id)
    )
      throw new Error('Invalid podcast feed data.');
    let url: URL;
    try {
      url = podcastFeedUrl(feed.url);
    } catch {
      throw new Error('Invalid podcast feed data.');
    }
    if (
      url.href !== feed.url ||
      feedUrls.has(feed.url) ||
      !storedText(feed.title, 200) ||
      !Array.isArray(feed.episodes) ||
      feed.episodes.length > PODCAST_EPISODE_LIMIT ||
      !Number.isSafeInteger(feed.updatedAt) ||
      feed.updatedAt < 0
    )
      throw new Error('Invalid podcast feed data.');
    const guids = new Set<string>();
    for (const episode of feed.episodes) {
      if (
        !episode ||
        typeof episode !== 'object' ||
        !storedText(episode.guid, 1000) ||
        guids.has(episode.guid) ||
        !storedText(episode.title, 500) ||
        !secondsValue(episode.positionSeconds) ||
        !Array.isArray(episode.segments) ||
        episode.segments.length > PODCAST_SEGMENT_LIMIT ||
        typeof episode.finished !== 'boolean' ||
        !Number.isSafeInteger(episode.updatedAt) ||
        episode.updatedAt < 0
      )
        throw new Error('Invalid podcast feed data.');
      if (episode.finished) {
        if (!Number.isSafeInteger(episode.finishedAt) || episode.finishedAt! < 0)
          throw new Error('Invalid podcast feed data.');
      } else if (episode.finishedAt !== undefined) {
        throw new Error('Invalid podcast feed data.');
      }
      let previousEnd = -1;
      for (const segment of episode.segments) {
        if (
          !segment ||
          typeof segment !== 'object' ||
          !secondsValue(segment.start) ||
          !secondsValue(segment.end) ||
          segment.end <= segment.start ||
          segment.start <= previousEnd
        )
          throw new Error('Invalid podcast feed data.');
        previousEnd = segment.end;
      }
      guids.add(episode.guid);
    }
    feedIds.add(feed.id);
    feedUrls.add(feed.url);
  }
  const state = value as PodcastFeedState;
  if (new TextEncoder().encode(JSON.stringify(state)).length > PODCAST_FEED_BYTES)
    throw new Error('Podcast feed storage limit reached.');
  return state;
}

export function addPodcastFeed(
  data: PodcastFeedState,
  feedUrl: string,
  parsed: ParsedPodcastFeed,
  now = Date.now(),
): PodcastFeedState {
  const state = podcastFeedState(data);
  const url = podcastFeedUrl(feedUrl).href;
  if (!parsed || !storedText(parsed.title, 200)) throw new Error('Podcast feed title missing.');
  if (!Array.isArray(parsed.episodes) || parsed.episodes.length > PODCAST_EPISODE_LIMIT)
    throw new Error('Podcast feed episode limit reached.');
  const seeds: PodcastEpisodeSeed[] = [];
  const seen = new Set<string>();
  for (const seed of parsed.episodes) {
    if (
      !seed ||
      !storedText(seed.guid, 1000) ||
      !storedText(seed.title, 500) ||
      seen.has(seed.guid)
    )
      throw new Error('Invalid podcast episode.');
    seen.add(seed.guid);
    seeds.push(seed);
  }
  if (!seeds.length) throw new Error('Podcast feed has no episode GUIDs.');
  const existing = state.feeds.find((feed) => feed.url === url);
  if (!existing && state.feeds.length >= PODCAST_FEED_LIMIT)
    throw new Error('At most 25 podcast feeds.');
  const previous = new Map((existing?.episodes ?? []).map((episode) => [episode.guid, episode]));
  // A rotating RSS window must not silently evict local listening history.
  // Reserve slots for every tracked GUID, even when it is absent from the feed.
  const tracked = new Set(
    [...previous.values()]
      .filter(
        (episode) => episode.positionSeconds > 0 || episode.segments.length > 0 || episode.finished,
      )
      .map((episode) => episode.guid),
  );
  let free = PODCAST_EPISODE_LIMIT - tracked.size;
  const selected = seeds.filter((seed) => {
    if (tracked.has(seed.guid)) return true;
    if (!free) return false;
    free--;
    return true;
  });
  const episodes: PodcastEpisode[] = selected.map((seed) => {
    const prior = previous.get(seed.guid);
    return prior
      ? { ...prior, title: seed.title, updatedAt: now }
      : {
          guid: seed.guid,
          title: seed.title,
          positionSeconds: 0,
          segments: [],
          finished: false,
          updatedAt: now,
        };
  });
  for (const episode of previous.values()) {
    if (tracked.has(episode.guid) && !seen.has(episode.guid)) episodes.push(episode);
  }
  const feed: PodcastFeed = {
    id: existing?.id ?? crypto.randomUUID(),
    url,
    title: parsed.title,
    episodes,
    updatedAt: now,
  };
  const next: PodcastFeedState = {
    version: 1,
    feeds: existing
      ? state.feeds.map((row) => (row.id === feed.id ? feed : row))
      : [...state.feeds, feed],
  };
  return podcastFeedState(next);
}

export function refreshPodcastFeed(
  data: PodcastFeedState,
  feedId: string,
  parsed: ParsedPodcastFeed,
  now = Date.now(),
): PodcastFeedState {
  const state = podcastFeedState(data);
  const current = state.feeds.find((feed) => feed.id === feedId);
  if (!current) throw new Error('Podcast feed not found.');
  const refreshed = addPodcastFeed(state, current.url, parsed, now);
  const feed = refreshed.feeds.find((row) => row.id === feedId)!;
  const seen = new Set(feed.episodes.map((episode) => episode.guid));
  const room = Math.max(0, PODCAST_EPISODE_LIMIT - feed.episodes.length);
  const episodes = [
    ...feed.episodes,
    ...current.episodes.filter((episode) => !seen.has(episode.guid)).slice(0, room),
  ];
  return podcastFeedState({
    version: 1,
    feeds: refreshed.feeds.map((row) => (row.id === feedId ? { ...row, episodes } : row)),
  });
}

function updateEpisode(
  data: PodcastFeedState,
  feedId: string,
  guid: string,
  edit: (episode: PodcastEpisode) => PodcastEpisode,
): PodcastFeedState {
  const state = podcastFeedState(data);
  const feed = state.feeds.find((row) => row.id === feedId);
  const episode = feed?.episodes.find((row) => row.guid === guid);
  if (!feed || !episode) throw new Error('Podcast episode not found.');
  const nextEpisode = edit(episode);
  return podcastFeedState({
    version: 1,
    feeds: state.feeds.map((row) =>
      row.id === feed.id
        ? {
            ...row,
            episodes: row.episodes.map((item) => (item.guid === guid ? nextEpisode : item)),
          }
        : row,
    ),
  });
}

export interface PodcastProgressInput {
  feedId: string;
  guid: string;
  positionSeconds: number;
}

export function recordPodcastResume(
  data: PodcastFeedState,
  input: PodcastProgressInput,
  now = Date.now(),
): PodcastFeedState {
  if (!secondsValue(input.positionSeconds)) throw new Error('Enter a valid resume position.');
  return updateEpisode(data, input.feedId, input.guid, (episode) => ({
    ...episode,
    positionSeconds: input.positionSeconds,
    updatedAt: now,
  }));
}

export function clearPodcastResume(
  data: PodcastFeedState,
  input: Pick<PodcastProgressInput, 'feedId' | 'guid'>,
  now = Date.now(),
): PodcastFeedState {
  return updateEpisode(data, input.feedId, input.guid, (episode) => ({
    ...episode,
    positionSeconds: 0,
    updatedAt: now,
  }));
}

export interface PodcastSegmentInput {
  feedId: string;
  guid: string;
  start: number;
  end: number;
}

export interface PodcastSegmentEditInput extends PodcastSegmentInput {
  expected: Readonly<PodcastSegment>;
}

export interface PodcastSegmentRef {
  feedId: string;
  guid: string;
  expected: Readonly<PodcastSegment>;
}

// Ranges are normalized, sorted and non-overlapping. A list position can refer to a
// different segment after a concurrent edit; require the exact range the caller saw.
function findPodcastSegment(
  segments: readonly PodcastSegment[],
  expected: Readonly<PodcastSegment>,
) {
  return segments.findIndex(
    (segment) => segment.start === expected.start && segment.end === expected.end,
  );
}

function mergePodcastSegments(segments: readonly PodcastSegment[]): PodcastSegment[] {
  const sorted = segments
    .map((segment) => ({ ...segment }))
    .sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: PodcastSegment[] = [];
  for (const segment of sorted) {
    const last = merged.at(-1);
    if (last && segment.start <= last.end) last.end = Math.max(last.end, segment.end);
    else merged.push({ ...segment });
  }
  return merged;
}

export function recordPodcastSegment(
  data: PodcastFeedState,
  input: PodcastSegmentInput,
  now = Date.now(),
): PodcastFeedState {
  if (!secondsValue(input.start) || !secondsValue(input.end) || input.end <= input.start)
    throw new Error('Enter a valid listened segment.');
  return updateEpisode(data, input.feedId, input.guid, (episode) => {
    const merged = mergePodcastSegments([
      ...episode.segments,
      { start: input.start, end: input.end },
    ]);
    if (merged.length > PODCAST_SEGMENT_LIMIT)
      throw new Error('At most 100 listened segments per episode.');
    return { ...episode, segments: merged, updatedAt: now };
  });
}

export function editPodcastSegment(
  data: PodcastFeedState,
  input: PodcastSegmentEditInput,
  now = Date.now(),
): PodcastFeedState {
  if (!secondsValue(input.start) || !secondsValue(input.end) || input.end <= input.start)
    throw new Error('Enter a valid listened segment.');
  return updateEpisode(data, input.feedId, input.guid, (episode) => {
    const currentIndex = findPodcastSegment(episode.segments, input.expected);
    if (currentIndex < 0)
      throw new Error('That listened segment changed. Cancel this edit and select it again.');
    const merged = mergePodcastSegments(
      episode.segments.map((segment, index) =>
        index === currentIndex ? { start: input.start, end: input.end } : segment,
      ),
    );
    if (merged.length > PODCAST_SEGMENT_LIMIT)
      throw new Error('At most 100 listened segments per episode.');
    return { ...episode, segments: merged, updatedAt: now };
  });
}

export function deletePodcastSegment(
  data: PodcastFeedState,
  input: PodcastSegmentRef,
  now = Date.now(),
): PodcastFeedState {
  return updateEpisode(data, input.feedId, input.guid, (episode) => {
    const currentIndex = findPodcastSegment(episode.segments, input.expected);
    if (currentIndex < 0)
      throw new Error('That listened segment changed. Select it again before deleting.');
    const segments = episode.segments
      .filter((_, index) => index !== currentIndex)
      .map((segment) => ({ ...segment }));
    return { ...episode, segments, updatedAt: now };
  });
}

export function finishPodcastEpisode(
  data: PodcastFeedState,
  input: Pick<PodcastProgressInput, 'feedId' | 'guid'>,
  now = Date.now(),
): PodcastFeedState {
  const state = podcastFeedState(data);
  const feed = state.feeds.find((row) => row.id === input.feedId);
  const episode = feed?.episodes.find((row) => row.guid === input.guid);
  if (!feed || !episode) throw new Error('Podcast episode not found.');
  if (episode.finished) return data;
  return updateEpisode(data, input.feedId, input.guid, (row) => ({
    ...row,
    finished: true,
    finishedAt: now,
    updatedAt: now,
  }));
}

export function deletePodcastFeed(data: PodcastFeedState, id: string): PodcastFeedState {
  const state = podcastFeedState(data);
  return podcastFeedState({
    version: 1,
    feeds: state.feeds.filter((feed) => feed.id !== id),
  });
}

export interface PodcastProgressExport {
  version: 1;
  provenance: 'local-podcast-progress';
  feeds: Array<{
    url: string;
    title: string;
    episodes: Array<{
      guid: string;
      title: string;
      positionSeconds: number;
      segments: PodcastSegment[];
      finished: boolean;
    }>;
  }>;
}

export function podcastProgressExport(data: PodcastFeedState): PodcastProgressExport {
  const state = podcastFeedState(data);
  return {
    version: 1,
    provenance: 'local-podcast-progress',
    feeds: state.feeds.map((feed) => ({
      url: feed.url,
      title: feed.title,
      episodes: feed.episodes.map((episode) => ({
        guid: episode.guid,
        title: episode.title,
        positionSeconds: episode.positionSeconds,
        segments: episode.segments.map((segment) => ({
          start: segment.start,
          end: segment.end,
        })),
        finished: episode.finished,
      })),
    })),
  };
}

function progressObject(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Invalid podcast progress export.');
  const row = value as Record<string, unknown>;
  if (
    Object.keys(row).length !== keys.length ||
    Object.keys(row).some((key) => !keys.includes(key))
  )
    throw new Error('Invalid podcast progress export.');
  return row;
}

/** Strict restore of the extension's own JSON export. Writes no provider delivery or other keys. */
export function parsePodcastProgressRestore(raw: string, now = Date.now()): PodcastFeedState {
  if (typeof raw !== 'string') throw new Error('Invalid podcast progress export.');
  if (new TextEncoder().encode(raw).length > PODCAST_RESTORE_BYTES)
    throw new Error(PODCAST_RESTORE_TOO_LARGE);
  if (!Number.isSafeInteger(now) || now < 0) throw new Error('Invalid restore timestamp.');
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new Error('Invalid podcast progress export.');
  }
  const root = progressObject(value, ['version', 'provenance', 'feeds']);
  if (root.version !== 1 || root.provenance !== 'local-podcast-progress')
    throw new Error('Unsupported podcast progress export.');
  if (!Array.isArray(root.feeds) || root.feeds.length > PODCAST_FEED_LIMIT)
    throw new Error('Invalid podcast progress export.');
  const feedUrls = new Set<string>();
  const feeds: PodcastFeed[] = [];
  for (const item of root.feeds as unknown[]) {
    const row = progressObject(item, ['url', 'title', 'episodes']);
    const rawUrl = row.url;
    const title = row.title;
    const sourceEpisodes = row.episodes;
    if (
      typeof rawUrl !== 'string' ||
      !storedText(title, 200) ||
      !Array.isArray(sourceEpisodes) ||
      !sourceEpisodes.length ||
      sourceEpisodes.length > PODCAST_EPISODE_LIMIT
    )
      throw new Error('Invalid podcast progress export.');
    let url: URL;
    try {
      url = podcastFeedUrl(rawUrl);
    } catch {
      throw new Error('Invalid podcast progress export.');
    }
    if (url.href !== rawUrl || feedUrls.has(rawUrl))
      throw new Error('Invalid podcast progress export.');
    const guids = new Set<string>();
    const episodes: PodcastEpisode[] = [];
    for (const episodeValue of sourceEpisodes as unknown[]) {
      const episode = progressObject(episodeValue, [
        'guid',
        'title',
        'positionSeconds',
        'segments',
        'finished',
      ]);
      const guid = episode.guid;
      const episodeTitle = episode.title;
      const positionSeconds = episode.positionSeconds;
      const sourceSegments = episode.segments;
      const finished = episode.finished;
      if (
        !storedText(guid, 1000) ||
        !storedText(episodeTitle, 500) ||
        !secondsValue(positionSeconds) ||
        !Array.isArray(sourceSegments) ||
        sourceSegments.length > PODCAST_SEGMENT_LIMIT ||
        typeof finished !== 'boolean'
      )
        throw new Error('Invalid podcast progress export.');
      if (guids.has(guid)) throw new Error('Invalid podcast progress export.');
      guids.add(guid);
      const segments: PodcastSegment[] = [];
      let previousEnd = -1;
      for (const segmentValue of sourceSegments as unknown[]) {
        const segment = progressObject(segmentValue, ['start', 'end']);
        const start = segment.start;
        const end = segment.end;
        if (!secondsValue(start) || !secondsValue(end) || end <= start || start <= previousEnd)
          throw new Error('Invalid podcast progress export.');
        previousEnd = end;
        segments.push({ start, end });
      }
      episodes.push({
        guid,
        title: episodeTitle,
        positionSeconds,
        segments,
        finished,
        ...(finished ? { finishedAt: now } : {}),
        updatedAt: now,
      });
    }
    feedUrls.add(rawUrl);
    feeds.push({
      id: crypto.randomUUID(),
      url: url.href,
      title,
      episodes,
      updatedAt: now,
    });
  }
  return podcastFeedState({ version: 1, feeds });
}

export function podcastStoreIsEmpty(data: PodcastFeedState): boolean {
  return podcastFeedState(data).feeds.length === 0;
}

/** Preview strict restore and require an empty podcast store before writing can begin. */
export async function previewPodcastRestore(raw: string): Promise<PodcastFeedState> {
  const data = parsePodcastProgressRestore(raw);
  if (!podcastStoreIsEmpty(podcastFeedState(await get(PODCAST_FEEDS_KEY))))
    throw new Error('Restore requires an empty podcast store.');
  return data;
}

/** Restore only local podcast progress into an empty store. No provider delivery or other keys. */
export async function restorePodcastProgress(raw: string): Promise<void> {
  const incoming = parsePodcastProgressRestore(raw);
  await update(PODCAST_FEEDS_KEY, (current) => {
    if (!podcastStoreIsEmpty(podcastFeedState(current)))
      throw new Error('Podcast store changed; nothing restored.');
    return incoming;
  });
}

export async function listPodcastFeeds(): Promise<PodcastFeedState> {
  return podcastFeedState(await get(PODCAST_FEEDS_KEY));
}

export async function changePodcastFeeds(
  edit: (state: PodcastFeedState) => PodcastFeedState,
  authorize?: () => Promise<void>,
): Promise<void> {
  await withStorageLock(PODCAST_FEEDS_KEY, async () => {
    const prior = await get(PODCAST_FEEDS_KEY);
    const next = edit(podcastFeedState(prior));
    podcastFeedState(next);
    // A network-backed operation must still be authorized after waiting for
    // another extension tab's podcast write, not merely before starting fetch.
    if (authorize) await authorize();
    if (next !== prior) await set(PODCAST_FEEDS_KEY, next);
  });
}
