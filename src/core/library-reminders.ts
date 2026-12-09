import { browser } from 'wxt/browser';
import { loadPersonalEntries, type PersonalEntry } from './library';
import { get, update, withStorageLock } from './storage';

const CHECKPOINT = 'library-reminder-day:v1';

export function localDate(now: number): string {
  const date = new Date(now);
  return [
    String(date.getFullYear()).padStart(4, '0'),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-');
}
export function dueReminders(rows: readonly PersonalEntry[], date: string): number {
  return rows.filter((row) => row.reminder === date).length;
}

/** One aggregate notification per local day, no titles, external lookups or overdue spam. */
export async function deliverLibraryReminders(now = Date.now()): Promise<void> {
  await withStorageLock('library-reminder-delivery', async () => {
    if ((await get('settings'))?.libraryReminders !== true || !browser.notifications) return;
    if (!(await browser.permissions.contains({ permissions: ['notifications'] }))) return;
    const today = localDate(now);
    if ((await get(CHECKPOINT)) === today) return;
    const count = dueReminders(await loadPersonalEntries(), today);
    if (!count) return;
    if (
      (await get('settings'))?.libraryReminders !== true ||
      !(await browser.permissions.contains({ permissions: ['notifications'] }))
    )
      return;
    // Reserve before dispatch, so worker death cannot cause repeated alerts.
    await update(CHECKPOINT, () => today);
    await browser.notifications.create('omni-library-reminder-' + today, {
      type: 'basic',
      iconUrl: browser.runtime.getURL('/icon/128.png'),
      title: 'OmniScrobbler library reminder',
      message:
        count +
        (count === 1 ? ' title to check today.' : ' titles to check today.') +
        ' Open Library to review.',
    });
  });
}
