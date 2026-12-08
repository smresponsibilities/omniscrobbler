import { browser } from 'wxt/browser';
import { applicationLedgerDatabase, usesLedger } from './ledger/runtime';
import { createResolver } from './resolver/fuzzy-engine';

interface SavedMatch {
  key: string;
  label: string;
  detail: string;
}

function decisionKeys(values: Record<string, unknown>): string[] {
  return Object.keys(values).filter(
    (key) => key.startsWith('alias:') || key.startsWith('not-media:'),
  );
}

async function graph() {
  if (!usesLedger()) return undefined;
  return createResolver({
    database: await applicationLedgerDatabase(),
    now: Date.now,
    capacity: 1000,
    search: async () => [],
    diagnostic: () => {},
  });
}

function readable(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** Only expose saved decisions, never credentials, arbitrary storage or request headers. */
export async function listSavedMatches(): Promise<SavedMatch[]> {
  const values = await browser.storage.local.get(null);
  const rows = decisionKeys(values).map((key) => {
    const value = values[key];
    const title =
      value && typeof value === 'object' && 'title' in value && typeof value.title === 'string'
        ? value.title
        : undefined;
    return {
      key,
      label: title ?? (key.startsWith('not-media:') ? 'Not media' : 'Saved correction'),
      detail: readable(key),
    };
  });
  const pins = (await (await graph())?.exportPins()) ?? [];
  for (const [index, pin] of pins.entries()) {
    rows.push({
      key: 'pin:' + index,
      label: pin.candidate.media.title,
      detail: pin.lookup.title + ' · ' + pin.lookup.site,
    });
  }
  return rows.sort((a, b) => a.label.localeCompare(b.label) || a.key.localeCompare(b.key));
}

/** Explicit UI action. Retains history, credentials, receipts and delivery jobs. */
export async function clearSavedMatches(): Promise<void> {
  const values = await browser.storage.local.get(null);
  const keys = [...decisionKeys(values), 'resolveCache'];
  // Legacy single-title caches are also discarded, but no account or history keys.
  keys.push(...Object.keys(values).filter((key) => key.startsWith('resolve:')));
  await (await graph())?.clearMatches();
  await browser.storage.local.remove(keys);
}
