import { browser } from 'wxt/browser';
import { get, update, withStorageLock } from './storage';
import { applicationLedger } from './ledger/runtime';

export type DigestMode = 'off' | 'weekly' | 'monthly';

export function digestMode(value: unknown): DigestMode {
  return value === 'weekly' || value === 'monthly' ? value : 'off';
}

export interface DigestPeriod {
  since: number;
  until: number;
  key: string;
}

const DAY = 86_400_000;

/** UTC calendar periods, not rolling 7/30-day intervals. Only the latest closed period. */
export function previousPeriod(mode: Exclude<DigestMode, 'off'>, now: number): DigestPeriod {
  const date = new Date(now);
  const day = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
  const end =
    mode === 'weekly'
      ? day - ((date.getUTCDay() + 6) % 7) * DAY
      : Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
  const since =
    mode === 'weekly' ? end - 7 * DAY : Date.UTC(date.getUTCFullYear(), date.getUTCMonth() - 1, 1);
  return { since, until: end - 1, key: mode + ':' + new Date(end).toISOString().slice(0, 10) };
}

const KEY = 'local-digest-checkpoint';

export async function deliverDigest(now = Date.now()): Promise<void> {
  await withStorageLock('digest-delivery', async () => {
    const mode = digestMode((await get('settings'))?.digestMode);
    if (mode === 'off' || !browser.notifications) return;
    if (!(await browser.permissions.contains({ permissions: ['notifications'] }))) return;
    const period = previousPeriod(mode, now);
    const checkpoint = await get(KEY + ':' + mode);
    if (checkpoint === period.key) return;
    const ledger = await applicationLedger();
    let cursor: [number, string] | undefined;
    let watched = 0;
    let read = 0;
    for (;;) {
      const page = await ledger.historyPage(500, cursor, {
        since: period.since,
        until: period.until,
        status: 'completed',
      });
      for (const row of page) {
        if (row.state.kind === 'novel' || row.state.kind === 'manga') read++;
        else watched++;
      }
      if (page.length < 500) break;
      const last = page.at(-1)!;
      cursor = [last.createdAt, last.id];
    }
    if (digestMode((await get('settings'))?.digestMode) !== mode) return;
    if (!(await browser.permissions.contains({ permissions: ['notifications'] }))) return;
    // Reserve before emitting: never duplicate after a worker crash. A crash can miss a digest.
    await update(KEY + ':' + mode, () => period.key);
    if (!watched && !read) return;
    await browser.notifications.create('omni-digest-' + period.key, {
      type: 'basic',
      iconUrl: browser.runtime.getURL('/icon/128.png'),
      title:
        mode === 'weekly'
          ? 'Your weekly OmniScrobbler activity'
          : 'Your monthly OmniScrobbler activity',
      message: watched + ' watched · ' + read + ' read — local completed records',
    });
  });
}
