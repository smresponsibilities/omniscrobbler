import { browser } from 'wxt/browser';
import { get, update } from '../storage';
import { sourceMediaKey } from '../media-identity';
import type { MediaState, ResolvedMedia } from '../../types';

export const CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const CACHE_LIMIT = 1000;
export const MATCH_DECISIONS_LOCK = 'resolver:user-decisions';

export interface CacheEntry {
  media: ResolvedMedia;
  cachedAt: number;
  accessedAt: number;
  ruleRevision: string;
}

type Cache = Record<string, CacheEntry>;

async function currentRuleRevision(): Promise<string> {
  const revision = (await get('settings'))?.cleanupRulesRevision;
  return typeof revision === 'string' ? revision : 'initial';
}

export function normalizedTitle(raw: string): string {
  return raw.trim().toLowerCase();
}

function prefix(state: MediaState): string {
  return `${state.kind}:${encodeURIComponent(normalizedTitle(state.rawTitle))}:`;
}

export function resolutionKey(state: MediaState): string {
  const source = sourceMediaKey(state);
  if (source) return 'v2:' + encodeURIComponent(source);
  let origin = '';
  try {
    origin = new URL(state.url).origin;
  } catch {
    // Legacy records can lack a URL.
  }
  return prefix(state) + encodeURIComponent(state.connectorId + (origin ? '@' + origin : ''));
}

export function decisionKey(type: 'alias' | 'not-media', state: MediaState): string {
  return `${type}:${resolutionKey(state)}`;
}

export async function isNotMedia(state: MediaState): Promise<boolean> {
  return Boolean(
    (await get(decisionKey('not-media', state))) ??
    (!sourceMediaKey(state) && (await get(`not-media:${normalizedTitle(state.rawTitle)}`))),
  );
}

export async function readCache(
  state: MediaState,
  now = Date.now(),
  ruleRevision?: string,
): Promise<ResolvedMedia | undefined> {
  const revision = ruleRevision ?? (await currentRuleRevision());
  const key = resolutionKey(state);
  let result: ResolvedMedia | undefined;
  await update('resolveCache', (raw) => {
    const cache = (raw as Cache | undefined) ?? {};
    const entry = cache[key];
    if (!entry) return cache;
    if (
      entry.ruleRevision !== revision ||
      entry.media.kind !== state.kind ||
      (state.year !== undefined &&
        entry.media.year !== undefined &&
        state.year !== entry.media.year) ||
      now - entry.cachedAt >= CACHE_TTL_MS
    ) {
      const next = { ...cache };
      delete next[key];
      return next;
    }
    result = entry.media;
    return { ...cache, [key]: { ...entry, accessedAt: now } };
  });
  return result;
}

export async function writeCache(
  state: MediaState,
  media: ResolvedMedia,
  now = Date.now(),
  ruleRevision?: string,
): Promise<void> {
  const revision = ruleRevision ?? (await currentRuleRevision());
  if (revision !== (await currentRuleRevision())) return;
  const key = resolutionKey(state);
  await update('resolveCache', (raw) => {
    const cache = (raw as Cache | undefined) ?? {};
    const next = Object.fromEntries(
      Object.entries(cache)
        .filter(
          ([k, e]) => k !== key && e.ruleRevision === revision && now - e.cachedAt < CACHE_TTL_MS,
        )
        .sort((a, b) => b[1].accessedAt - a[1].accessedAt)
        .slice(0, CACHE_LIMIT - 1),
    );
    return { ...next, [key]: { media, cachedAt: now, accessedAt: now, ruleRevision: revision } };
  });
}

export async function invalidateResolution(state: MediaState): Promise<void> {
  await update('resolveCache', (raw) => {
    const cache = (raw as Cache | undefined) ?? {};
    return Object.fromEntries(
      Object.entries(cache).filter(
        ([key]) => key !== resolutionKey(state) && !key.startsWith(prefix(state)),
      ),
    );
  });
  // Old unversioned entries are never read: remove the matching legacy key lazily.
  await browser.storage.local.remove(
    `resolve:${state.connectorId}:${normalizedTitle(state.rawTitle)}`,
  );
}
