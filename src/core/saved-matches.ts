import { browser } from 'wxt/browser';
import { applicationLedgerDatabase, usesLedger } from './ledger/runtime';
import { createResolver, keyOf, normalize } from './resolver/fuzzy-engine';
import { MATCH_DECISIONS_LOCK } from './resolver/cache';
import { update, withStorageLock } from './storage';
import { effectiveRules } from './rules-editor';
import { cleanTitle } from './resolver/clean';
import type { Pin } from './resolver/resolver-contract';
import type { MediaKind } from '../types';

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

// The review snapshot contains only the known decision namespace and pins. Keep it private so
// the options view renders only labels and never needs to transfer opaque persisted records.
const reviews = new WeakMap<readonly SavedMatch[], string>();

function reviewStamp(values: Record<string, unknown>, pins: readonly Pin[]): string {
  return JSON.stringify([
    decisionKeys(values)
      .sort()
      .map((key) => [key, values[key]]),
    pins,
  ]);
}

/** Only expose saved decisions, never credentials, arbitrary storage or request headers. */
export function listSavedMatches(): Promise<readonly SavedMatch[]> {
  return withStorageLock(MATCH_DECISIONS_LOCK, async () => {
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
    for (const pin of pins) {
      rows.push({
        key: 'pin:' + keyOf(pin.lookup),
        label: pin.candidate.media.title,
        detail: pin.lookup.title + ' · ' + pin.lookup.site,
      });
    }
    reviews.set(rows, reviewStamp(values, pins));
    return rows.sort((a, b) => a.label.localeCompare(b.label) || a.key.localeCompare(b.key));
  });
}

/** Explicit UI action. Retains history, credentials, receipts and delivery jobs. */
export function clearSavedMatches(reviewed: readonly SavedMatch[]): Promise<boolean> {
  return withStorageLock(MATCH_DECISIONS_LOCK, async () => {
    const values = await browser.storage.local.get(null);
    const resolver = await graph();
    const pins = (await resolver?.exportPins()) ?? [];
    if (reviews.get(reviewed) !== reviewStamp(values, pins)) return false;
    // Legacy single-title caches are also discarded, but no account or history keys.
    const keys = [
      ...decisionKeys(values),
      ...Object.keys(values).filter((key) => key.startsWith('resolve:')),
    ];
    await resolver?.clearMatches();
    await update('resolveCache', () => null);
    if (keys.length) await browser.storage.local.remove(keys);
    return true;
  });
}

/** Match the paired correction without relying on a mutable array index. */
async function linkedPin(key: string, pin: Pin): Promise<boolean> {
  if (!key.startsWith('alias:')) return false;
  if (pin.decisionKey) return pin.decisionKey === key;
  const scope = key.slice('alias:'.length);
  if (scope.startsWith('v2:')) {
    return readable(scope.slice(3)) === pin.lookup.site;
  }
  const parts = scope.split(':');
  if (parts.length !== 3 || parts[0] !== pin.lookup.kind) return false;
  const source = readable(parts[2]!);
  const origin = source.slice(source.indexOf('@') + 1);
  if (!source.includes('@') || origin !== pin.lookup.site) return false;
  const title = cleanTitle(readable(parts[1]!), await effectiveRules(), parts[0] as MediaKind);
  return normalize(title) === normalize(pin.lookup.title);
}

/** Forget a stored decision and its linked exact cache/pin, not the user's history. */
export function removeSavedMatch(key: string, reviewed: readonly SavedMatch[]): Promise<boolean> {
  return withStorageLock(MATCH_DECISIONS_LOCK, async () => {
    const values = await browser.storage.local.get(null);
    const resolver = await graph();
    const pins = (await resolver?.exportPins()) ?? [];
    if (reviews.get(reviewed) !== reviewStamp(values, pins)) return false;
    const aliases = decisionKeys(values);
    const selected = pins.find((pin) => 'pin:' + keyOf(pin.lookup) === key);
    if (!selected && !aliases.includes(key)) return false;
    const related = selected
      ? (
          await Promise.all(
            aliases.map(async (alias) => ({
              alias,
              linked: await linkedPin(alias, selected),
            })),
          )
        )
          .filter((row) => row.linked)
          .map((row) => row.alias)
      : [key];
    const removePins = selected
      ? [selected]
      : (
          await Promise.all(
            pins.map(async (pin) => ({
              pin,
              linked: await linkedPin(key, pin),
            })),
          )
        )
          .filter((row) => row.linked)
          .map((row) => row.pin);
    for (const pin of removePins) await resolver?.unpin(pin.lookup);
    const scopes = new Set(related.map((alias) => alias.slice(alias.indexOf(':') + 1)));
    await update('resolveCache', (cache) =>
      cache
        ? Object.fromEntries(Object.entries(cache).filter(([scope]) => !scopes.has(scope)))
        : null,
    );
    if (related.length) await browser.storage.local.remove(related);
    return true;
  });
}
