import { browser } from 'wxt/browser';

/**
 * Per-origin "last successful read" stamp, written by the content-script host after each
 * non-null read so the options page can show connector breakage without asking the page.
 */
export async function markLastRead(originPattern: string, at: number): Promise<void> {
  await browser.storage.local.set({ [`lastRead:${originPattern}`]: at });
}

export async function lastReads(): Promise<Record<string, number>> {
  const all = await browser.storage.local.get(null);
  const stamps: Record<string, number> = {};
  for (const [key, value] of Object.entries(all)) {
    if (key.startsWith('lastRead:')) {
      stamps[key.slice('lastRead:'.length)] = value as number;
    }
  }
  return stamps;
}
