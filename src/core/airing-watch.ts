import { browser } from 'wxt/browser';
import { get, update, withStorageLock } from './storage';
import { nextAiringEpisode, AiringRateLimit, type AiringEpisode } from './airing-schedule';
import { hasDataConsent } from './data-consent';

export const AIRING_WATCH_KEY = 'airing-watches:v1';
const HOUR = 3600000;
export interface AiringWatch {
  id: number;
  title: string;
  token: string;
  nextCheck: number;
  checkedAt?: number;
  episode?: AiringEpisode | null;
  notifiedEpisode?: number;
  error?: boolean;
}
interface WatchData {
  version: 1;
  nextRequest: number;
  watches: AiringWatch[];
}
export function airingWatches(raw: unknown): WatchData {
  if (raw === undefined || raw === null) return { version: 1, nextRequest: 0, watches: [] };
  const value = raw as WatchData;
  if (
    value.version !== 1 ||
    !Number.isFinite(value.nextRequest) ||
    !Array.isArray(value.watches) ||
    value.watches.length > 25 ||
    value.watches.some(
      (row) =>
        !row ||
        !Number.isSafeInteger(row.id) ||
        row.id < 1 ||
        row.id > 2147483647 ||
        typeof row.title !== 'string' ||
        row.title.length > 500 ||
        typeof row.token !== 'string' ||
        !Number.isFinite(row.nextCheck),
    ) ||
    new Set(value.watches.map((row) => row.id)).size !== value.watches.length
  )
    throw new Error('Invalid airing watch data.');
  return value;
}
export async function listAiringWatches(): Promise<AiringWatch[]> {
  return airingWatches(await get(AIRING_WATCH_KEY)).watches;
}
export async function watchAiring(id: number, title: string): Promise<void> {
  if (!Number.isSafeInteger(id) || id < 1 || id > 2147483647 || !title.trim() || title.length > 500)
    throw new Error('Invalid anime identity.');
  await update(AIRING_WATCH_KEY, (raw) => {
    const data = airingWatches(raw);
    if (data.watches.some((row) => row.id === id)) return data;
    if (data.watches.length >= 25) throw new Error('At most 25 airing watches.');
    return {
      ...data,
      watches: [
        ...data.watches,
        { id, title: title.trim(), token: crypto.randomUUID(), nextCheck: 0 },
      ],
    };
  });
}
export async function unwatchAiring(id: number): Promise<void> {
  await update(AIRING_WATCH_KEY, (raw) => {
    const data = airingWatches(raw);
    return { ...data, watches: data.watches.filter((row) => row.id !== id) };
  });
}
export function nextWatch(data: WatchData, now: number): AiringWatch | undefined {
  if (now < data.nextRequest) return undefined;
  return data.watches
    .filter((row) => row.nextCheck <= now)
    .sort((a, b) => a.nextCheck - b.nextCheck || a.id - b.id)[0];
}
export function airingDue(row: AiringWatch, now: number): boolean {
  return (
    !!row.episode &&
    !row.error &&
    row.checkedAt !== undefined &&
    now - row.checkedAt <= 24 * HOUR &&
    row.episode.airingAt * 1000 <= now &&
    now - row.episode.airingAt * 1000 <= 6 * HOUR &&
    row.episode.episode > (row.notifiedEpisode ?? 0)
  );
}
async function hasAccess(): Promise<boolean> {
  return (
    (await browser.permissions.contains({ origins: ['https://graphql.anilist.co/*'] })) &&
    (await hasDataConsent('tracker'))
  );
}
export async function tickAiringWatches(now = Date.now()): Promise<void> {
  await withStorageLock('airing-watch-tick', async () => {
    const data = airingWatches(await get(AIRING_WATCH_KEY));
    if (!data.watches.length || !(await hasAccess())) return;
    if (
      (await get('settings'))?.airingAlerts === true &&
      browser.notifications &&
      (await browser.permissions.contains({ permissions: ['notifications'] }))
    ) {
      let count = 0;
      await update(AIRING_WATCH_KEY, (raw) => {
        const current = airingWatches(raw);
        return {
          ...current,
          watches: current.watches.map((row) => {
            if (!airingDue(row, now)) return row;
            count++;
            return { ...row, notifiedEpisode: row.episode!.episode };
          }),
        };
      });
      if (
        count &&
        (await get('settings'))?.airingAlerts === true &&
        (await browser.permissions.contains({ permissions: ['notifications'] }))
      ) {
        await browser.notifications
          .create('omni-airing-' + now, {
            type: 'basic',
            iconUrl: browser.runtime.getURL('/icon/128.png'),
            title: 'OmniScrobbler airing reminder',
            message:
              count +
              ' scheduled anime episode(s) due. Open Library; availability is not verified.',
          })
          .catch(() => {});
      }
    }
    let claimed: AiringWatch | undefined;
    await update(AIRING_WATCH_KEY, (raw) => {
      const current = airingWatches(raw);
      const row = nextWatch(current, now);
      if (!row) return current;
      claimed = row;
      return {
        ...current,
        nextRequest: now + 900000,
        watches: current.watches.map((item) =>
          item.token === row.token ? { ...item, nextCheck: now + 12 * HOUR } : item,
        ),
      };
    });
    if (!claimed) return;
    const watch = claimed as AiringWatch;
    if (
      !(await hasAccess()) ||
      !(await listAiringWatches()).some((row) => row.token === watch.token)
    )
      return;
    let episode: AiringEpisode | null = null;
    let failed = false;
    let retryAt = 0;
    try {
      episode = await nextAiringEpisode(watch.id);
    } catch (cause) {
      failed = true;
      if (cause instanceof AiringRateLimit) retryAt = cause.retryAt;
    }
    await update(AIRING_WATCH_KEY, (raw) => {
      const current = airingWatches(raw);
      return {
        ...current,
        nextRequest: Math.max(current.nextRequest, retryAt),
        watches: current.watches.map((row) =>
          row.token === watch.token
            ? { ...row, error: failed, ...(failed ? {} : { episode, checkedAt: now }) }
            : row,
        ),
      };
    });
  });
}
