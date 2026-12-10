import { browser } from 'wxt/browser';
import { get, update, withStorageLock } from './storage';
import { consentFetch, hasDataConsent } from './data-consent';
import { airingRetryAt } from './airing-schedule';

export const CHAPTER_WATCH_KEY = 'chapter-watches:v1';
export const CHAPTER_API = 'https://api.mangadex.org/*';
const HOUR = 3600000;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const lang = /^[a-z]{2,3}(?:-[a-z]{2,4})?$/;

export function mangaId(raw: string): string | undefined {
  try {
    const url = new URL(raw);
    if (url.origin !== 'https://mangadex.org' || url.username || url.password) return undefined;
    const id = /^\/title\/([^/]+)(?:\/|$)/.exec(url.pathname)?.[1];
    return id && uuid.test(id) ? id.toLowerCase() : undefined;
  } catch {
    return undefined;
  }
}
export interface ChapterRelease {
  id: string;
  chapter: number;
  published: number;
}
export interface ChapterWatch {
  mangaId: string;
  language: string;
  label: string;
  token: string;
  nextCheck: number;
  checkedAt?: number;
  latest?: ChapterRelease;
  unseen?: boolean;
  error?: boolean;
}
interface WatchState {
  version: 1;
  nextRequest: number;
  watches: ChapterWatch[];
}
function validRelease(value: ChapterRelease | undefined): boolean {
  return (
    value === undefined ||
    (!!value &&
      typeof value.id === 'string' &&
      uuid.test(value.id) &&
      Number.isFinite(value.chapter) &&
      value.chapter >= 0 &&
      value.chapter <= 100000 &&
      Number.isFinite(value.published))
  );
}
export function chapterState(raw: unknown): WatchState {
  if (raw === undefined || raw === null) return { version: 1, nextRequest: 0, watches: [] };
  const state = raw as WatchState;
  if (
    state.version !== 1 ||
    !Number.isFinite(state.nextRequest) ||
    !Array.isArray(state.watches) ||
    state.watches.length > 25 ||
    state.watches.some(
      (row) =>
        !row ||
        typeof row.mangaId !== 'string' ||
        !uuid.test(row.mangaId) ||
        typeof row.language !== 'string' ||
        !lang.test(row.language) ||
        typeof row.label !== 'string' ||
        row.label.length > 200 ||
        typeof row.token !== 'string' ||
        !Number.isFinite(row.nextCheck) ||
        !validRelease(row.latest),
    ) ||
    new Set(state.watches.map((row) => row.mangaId + ':' + row.language)).size !==
      state.watches.length
  )
    throw new Error('Invalid chapter watch data.');
  return state;
}
export function feedUrl(id: string, language: string): URL {
  if (!uuid.test(id) || !lang.test(language))
    throw new Error('Invalid manga identity or language.');
  const url = new URL('https://api.mangadex.org/manga/' + id + '/feed');
  url.searchParams.set('translatedLanguage[]', language);
  url.searchParams.set('order[chapter]', 'desc');
  url.searchParams.set('limit', '20');
  url.searchParams.set('includeExternalUrl', '0');
  url.searchParams.set('includeFuturePublishAt', '0');
  url.searchParams.set('includeEmptyPages', '0');
  url.searchParams.set('includeUnavailable', '0');
  return url;
}
export function latestChapter(
  body: unknown,
  manga: string,
  language: string,
  now: number,
): ChapterRelease | undefined {
  const payload = body as { result?: string; data?: unknown[] } | null;
  if (payload?.result !== 'ok' || !Array.isArray(payload.data) || payload.data.length > 20)
    throw new Error('Invalid chapter feed response.');
  let latest: ChapterRelease | undefined;
  for (const raw of payload.data) {
    const row = raw as {
      id?: string;
      type?: string;
      attributes?: {
        chapter?: string;
        translatedLanguage?: string;
        readableAt?: string;
        publishAt?: string;
        pages?: number;
        externalUrl?: string | null;
      };
      relationships?: { id?: string; type?: string }[];
    } | null;
    const a = row?.attributes;
    if (
      !row ||
      row.type !== 'chapter' ||
      typeof row.id !== 'string' ||
      !uuid.test(row.id) ||
      !Array.isArray(row.relationships) ||
      !row.relationships.some(
        (item) =>
          item?.type === 'manga' &&
          typeof item.id === 'string' &&
          item.id.toLowerCase() === manga.toLowerCase(),
      ) ||
      !a ||
      a.translatedLanguage !== language ||
      (a.externalUrl !== undefined && a.externalUrl !== null && a.externalUrl !== '') ||
      !Number.isInteger(a.pages) ||
      (a.pages ?? 0) <= 0 ||
      typeof a.chapter !== 'string' ||
      !/^\d+(?:\.\d+)?$/.test(a.chapter) ||
      typeof a.publishAt !== 'string' ||
      typeof a.readableAt !== 'string'
    )
      continue;
    const chapter = Number(a.chapter);
    const published = Math.max(Date.parse(a.publishAt), Date.parse(a.readableAt));
    if (
      !Number.isFinite(chapter) ||
      chapter < 0 ||
      chapter > 100000 ||
      !Number.isFinite(published) ||
      published > now
    )
      continue;
    const candidate = { id: row.id.toLowerCase(), chapter, published };
    if (
      !latest ||
      candidate.chapter > latest.chapter ||
      (candidate.chapter === latest.chapter && candidate.published > latest.published)
    )
      latest = candidate;
  }
  return latest;
}
export function advanceChapter(
  row: ChapterWatch,
  release: ChapterRelease | undefined,
  now: number,
): ChapterWatch {
  if (!release || (row.latest && release.chapter <= row.latest.chapter))
    return { ...row, checkedAt: now, error: false };
  return {
    ...row,
    checkedAt: now,
    error: false,
    latest: release,
    unseen: row.latest !== undefined,
  };
}
export async function listChapterWatches(): Promise<ChapterWatch[]> {
  return chapterState(await get(CHAPTER_WATCH_KEY)).watches;
}
export async function addChapterWatch(url: string, language: string, label: string): Promise<void> {
  const id = mangaId(url);
  if (!id || !lang.test(language) || !label.trim() || label.length > 200)
    throw new Error('Use a MangaDex title URL, language code and local label.');
  await update(CHAPTER_WATCH_KEY, (raw) => {
    const state = chapterState(raw);
    if (state.watches.some((row) => row.mangaId === id && row.language === language)) return state;
    if (state.watches.length >= 25) throw new Error('At most 25 chapter watches.');
    return {
      ...state,
      watches: [
        ...state.watches,
        { mangaId: id, language, label: label.trim(), token: crypto.randomUUID(), nextCheck: 0 },
      ],
    };
  });
}
export async function removeChapterWatch(token: string): Promise<void> {
  await update(CHAPTER_WATCH_KEY, (raw) => {
    const state = chapterState(raw);
    return { ...state, watches: state.watches.filter((row) => row.token !== token) };
  });
}
export async function readChapterWatch(token: string): Promise<void> {
  await update(CHAPTER_WATCH_KEY, (raw) => {
    const state = chapterState(raw);
    return {
      ...state,
      watches: state.watches.map((row) => (row.token === token ? { ...row, unseen: false } : row)),
    };
  });
}
async function access(): Promise<boolean> {
  return (
    (await browser.permissions.contains({ origins: [CHAPTER_API] })) &&
    (await hasDataConsent('tracker'))
  );
}
export async function tickChapterWatches(now = Date.now()): Promise<void> {
  await withStorageLock('chapter-watch-tick', async () => {
    const data = chapterState(await get(CHAPTER_WATCH_KEY));
    if (!data.watches.length || now < data.nextRequest || !(await access())) return;
    let claimed: ChapterWatch | undefined;
    await update(CHAPTER_WATCH_KEY, (raw) => {
      const state = chapterState(raw);
      if (now < state.nextRequest) return state;
      const watch = state.watches
        .filter((row) => row.nextCheck <= now)
        .sort((a, b) => a.nextCheck - b.nextCheck)[0];
      if (!watch) return state;
      claimed = watch;
      return {
        ...state,
        nextRequest: now + 900000,
        watches: state.watches.map((row) =>
          row.token === watch.token ? { ...row, nextCheck: now + 12 * HOUR } : row,
        ),
      };
    });
    if (!claimed) return;
    const watch = claimed as ChapterWatch;
    if (!(await access()) || !(await listChapterWatches()).some((row) => row.token === watch.token))
      return;
    let release: ChapterRelease | undefined;
    let error = false;
    let retryAt = 0;
    try {
      const { response, body } = await consentFetch('tracker').json(
        feedUrl(watch.mangaId, watch.language),
        { credentials: 'omit', redirect: 'error' },
        true,
      );
      if (response.status === 429) retryAt = airingRetryAt(response.headers, now);
      if (!response.ok) throw new Error('Feed unavailable.');
      release = latestChapter(body, watch.mangaId, watch.language, now);
    } catch {
      error = true;
    }
    await update(CHAPTER_WATCH_KEY, (raw) => {
      const state = chapterState(raw);
      return {
        ...state,
        nextRequest: Math.max(state.nextRequest, retryAt),
        watches: state.watches.map((row) =>
          row.token === watch.token
            ? error
              ? { ...row, error: true }
              : advanceChapter(row, release, now)
            : row,
        ),
      };
    });
  });
}
