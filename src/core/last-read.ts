import { browser } from 'wxt/browser';
import { update } from './storage';
import { permissionPattern } from './site-pattern';

function validStamp(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

/**
 * Per-origin "last successful read" stamp, written by the content-script host after each
 * non-null read so the options page can show connector breakage without asking the page.
 */
export async function markLastRead(originPattern: string, at: number): Promise<void> {
  if (!validStamp(at) || permissionPattern(originPattern) !== originPattern) return;
  await update(`lastRead:${originPattern}`, (current) =>
    validStamp(current) && current >= at ? current : at,
  );
}

export async function lastReads(): Promise<Record<string, number>> {
  const all = await browser.storage.local.get(null);
  const stamps: Record<string, number> = {};
  for (const [key, value] of Object.entries(all)) {
    if (key.startsWith('lastRead:') && validStamp(value)) {
      stamps[key.slice('lastRead:'.length)] = value;
    }
  }
  return stamps;
}
