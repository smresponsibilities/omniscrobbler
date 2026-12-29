import { appConfig } from '../../app.config';
import { accountIdentityFor } from './account-identity';
import { consentFetch } from './data-consent';
import { get, update, withStorageLock } from './storage';

const BASE = 'https://api.trakt.tv';
const TOKEN_KEY = 'backends:trakt';
export const TRAKT_ACTION_KEY = 'account-actions:trakt:v1';

export type TraktKind = 'movie' | 'show';
export interface TraktIds {
  trakt?: number;
  imdb?: string;
  tmdb?: number;
  tvdb?: number;
}
export interface TraktTarget {
  kind: TraktKind;
  ids: TraktIds;
}
export interface TraktAccountPreview {
  target: TraktTarget;
  accountId: string;
  rating?: number;
  favourite: boolean;
}
export type TraktAccountAction =
  { kind: 'rating'; value: number } | { kind: 'favourite'; value: boolean };

interface TraktPlan {
  method: 'POST';
  path: string;
  body: Record<string, unknown>;
}
interface Receipt {
  key: string;
  operation: string;
  outcome: 'uncertain' | 'confirmed';
  at: number;
}
interface TraktAuth {
  access: string;
  accountId: string;
}

function validId(value: unknown): value is number {
  return (
    typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= 2147483647
  );
}

function traktIds(raw: unknown): TraktIds {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw))
    throw new Error('Invalid Trakt identity.');
  const value = raw as Record<string, unknown>;
  const ids: TraktIds = {};
  for (const key of Object.keys(value)) {
    if (!['trakt', 'imdb', 'tmdb', 'tvdb'].includes(key)) continue;
    const id = value[key];
    if (key === 'imdb') {
      if (typeof id !== 'string' || !/^tt\d{1,12}$/.test(id))
        throw new Error('Invalid Trakt identity.');
      ids.imdb = id;
    } else {
      if (!validId(id)) throw new Error('Invalid Trakt identity.');
      ids[key as 'trakt' | 'tmdb' | 'tvdb'] = id;
    }
  }
  if (!Object.keys(ids).length) throw new Error('Invalid Trakt identity.');
  return ids;
}

function normalizedIds(ids: TraktIds): TraktIds {
  return traktIds(ids);
}

export function validTraktTarget(target: TraktTarget): void {
  if (
    !target ||
    typeof target !== 'object' ||
    !['movie', 'show'].includes(target.kind) ||
    target.ids === null ||
    typeof target.ids !== 'object' ||
    Array.isArray(target.ids)
  )
    throw new Error('Invalid Trakt target.');
  traktIds(target.ids);
}

function matchIds(left: TraktIds, right: TraktIds): 'match' | 'none' | 'conflict' {
  const shared = Object.keys(left).filter((key) => key in right);
  if (!shared.length) return 'none';
  return shared.every(
    (key) => String(left[key as keyof TraktIds]) === String(right[key as keyof TraktIds]),
  )
    ? 'match'
    : 'conflict';
}

function listEntries(
  raw: unknown,
  kind: TraktKind,
): Array<{ row: Record<string, unknown>; ids: TraktIds }> {
  if (!Array.isArray(raw)) throw new Error('Invalid Trakt account list.');
  return raw.map((value) => {
    if (value === null || typeof value !== 'object' || Array.isArray(value))
      throw new Error('Invalid Trakt account list.');
    const row = value as Record<string, unknown>;
    const resource = row[kind];
    if (resource === null || typeof resource !== 'object' || Array.isArray(resource))
      throw new Error('Invalid Trakt account list.');
    return { row, ids: traktIds((resource as Record<string, unknown>).ids) };
  });
}

export function traktAccountPreview(
  ratingsRaw: unknown,
  favouritesRaw: unknown,
  target: TraktTarget,
  accountId: string,
): TraktAccountPreview {
  validTraktTarget(target);
  if (typeof accountId !== 'string' || !accountId.trim() || accountId.length > 200)
    throw new Error('Account could not be verified.');
  const ratingRows = listEntries(ratingsRaw, target.kind);
  const favouriteRows = listEntries(favouritesRaw, target.kind);
  const verdicts = <T extends { ids: TraktIds }>(rows: T[]) =>
    rows.map((entry) => ({ entry, verdict: matchIds(entry.ids, target.ids) }));
  const ratingVerdicts = verdicts(ratingRows);
  const favouriteVerdicts = verdicts(favouriteRows);
  if (
    ratingVerdicts.some((row) => row.verdict === 'conflict') ||
    favouriteVerdicts.some((row) => row.verdict === 'conflict')
  )
    throw new Error('Conflicting Trakt identity.');
  const matchedRatings = ratingVerdicts
    .filter((row) => row.verdict === 'match')
    .map((row) => row.entry);
  if (matchedRatings.length > 1) throw new Error('Duplicate Trakt rating entries.');
  let rating: number | undefined;
  if (matchedRatings.length === 1) {
    const value = matchedRatings[0]!.row.rating;
    if (!Number.isInteger(value) || (value as number) < 1 || (value as number) > 10)
      throw new Error('Invalid Trakt rating value.');
    rating = value as number;
  }
  const favourite = favouriteVerdicts.some((row) => row.verdict === 'match');
  return {
    target: { kind: target.kind, ids: normalizedIds(target.ids) },
    accountId,
    ...(rating !== undefined ? { rating } : {}),
    favourite,
  };
}

export function planTraktAccountAction(
  preview: TraktAccountPreview,
  action: TraktAccountAction,
): TraktPlan | undefined {
  validTraktTarget(preview.target);
  if (typeof preview.accountId !== 'string' || !preview.accountId.trim())
    throw new Error('Account could not be verified.');
  const resource = preview.target.kind === 'movie' ? 'movies' : 'shows';
  const ids = normalizedIds(preview.target.ids);
  if (action.kind === 'rating') {
    if (!Number.isInteger(action.value) || action.value < 0 || action.value > 10)
      throw new Error('Rating must be an integer from 0 to 10.');
    const current = preview.rating ?? 0;
    if (current === action.value) return undefined;
    return {
      method: 'POST',
      path: '/sync/ratings',
      body: { [resource]: [{ ids, rating: action.value }] },
    };
  }
  if (action.kind !== 'favourite' || typeof action.value !== 'boolean')
    throw new Error('Invalid action.');
  if (preview.favourite === action.value) return undefined;
  return {
    method: 'POST',
    path: action.value ? '/sync/favorites' : '/sync/favorites/remove',
    body: { [resource]: [{ ids }] },
  };
}

function receipts(raw: unknown): Receipt[] {
  if (raw === undefined || raw === null) return [];
  if (
    !Array.isArray(raw) ||
    raw.length > 2000 ||
    raw.some(
      (row) =>
        !row ||
        typeof row.key !== 'string' ||
        typeof row.operation !== 'string' ||
        !['confirmed', 'uncertain'].includes(row.outcome) ||
        !Number.isSafeInteger(row.at),
    )
  )
    throw new Error('Invalid account receipts.');
  return raw;
}

async function traktAuth(now: () => number): Promise<TraktAuth> {
  const config = await get(TOKEN_KEY);
  if (!config) throw new Error('Connect Trakt first.');
  const access = typeof config.accessToken === 'string' ? config.accessToken : '';
  if (!access || (typeof config.expiresAt === 'number' && config.expiresAt <= now()))
    throw new Error('Connect Trakt first.');
  const accountId = await accountIdentityFor(config);
  if (!accountId) throw new Error('Connect Trakt first.');
  return { access, accountId };
}

async function assertAuth(auth: TraktAuth, now: () => number): Promise<void> {
  const current = await traktAuth(now);
  if (current.access !== auth.access || current.accountId !== auth.accountId)
    throw new Error('Connected account changed.');
}

function headers(access: string, write = false): Record<string, string> {
  return {
    'trakt-api-version': '2',
    'trakt-api-key': appConfig.clients.trakt.clientId,
    ...(write ? { 'Content-Type': 'application/json' } : {}),
    Authorization: `Bearer ${access}`,
  };
}

async function readList(
  auth: TraktAuth,
  path: string,
  now: () => number,
  transport?: (url: string | URL, init?: RequestInit) => Promise<Response>,
): Promise<unknown> {
  await assertAuth(auth, now);
  const send = consentFetch('tracker', transport);
  const { response, body } = await send.json(BASE + path, {
    method: 'GET',
    headers: headers(auth.access),
  });
  await assertAuth(auth, now);
  if (!response.ok) throw new Error('Trakt request not confirmed.');
  return body;
}

async function inspectTarget(
  auth: TraktAuth,
  target: TraktTarget,
  now: () => number,
  transport?: (url: string | URL, init?: RequestInit) => Promise<Response>,
): Promise<TraktAccountPreview> {
  validTraktTarget(target);
  const kindPath = target.kind === 'movie' ? 'movies' : 'shows';
  const ratings = await readList(auth, '/sync/ratings/' + kindPath, now, transport);
  const favourites = await readList(auth, '/sync/favorites/' + kindPath, now, transport);
  return traktAccountPreview(ratings, favourites, target, auth.accountId);
}

export async function inspectTraktAccountAction(
  target: TraktTarget,
  now = Date.now,
  transport?: (url: string | URL, init?: RequestInit) => Promise<Response>,
): Promise<TraktAccountPreview> {
  validTraktTarget(target);
  const auth = await traktAuth(now);
  return inspectTarget(auth, target, now, transport);
}

export async function applyTraktAccountAction(
  expected: TraktAccountPreview,
  action: TraktAccountAction,
  now = Date.now,
  transport?: (url: string | URL, init?: RequestInit) => Promise<Response>,
): Promise<'unchanged' | 'confirmed' | 'uncertain'> {
  validTraktTarget(expected.target);
  if (typeof expected.accountId !== 'string' || !expected.accountId.trim())
    throw new Error('Account could not be verified.');
  let outcome: 'unchanged' | 'confirmed' | 'uncertain' = 'uncertain';
  await withStorageLock('trakt-account-actions', async () => {
    const auth = await traktAuth(now);
    if (auth.accountId !== expected.accountId)
      throw new Error('Account or current value changed. Refresh and review again.');
    const current = await inspectTarget(auth, expected.target, now, transport);
    if (JSON.stringify(current) !== JSON.stringify(expected))
      throw new Error('Account or current value changed. Refresh and review again.');
    const key = [
      current.accountId,
      current.target.kind,
      JSON.stringify(
        Object.entries(current.target.ids).sort(([left], [right]) => left.localeCompare(right)),
      ),
      action.kind,
    ].join(':');
    if (
      receipts(await get(TRAKT_ACTION_KEY)).some(
        (row) => row.key === key && row.outcome === 'uncertain',
      )
    )
      throw new Error(
        'Previous outcome uncertain. Inspect the provider; no repeated mutation allowed.',
      );
    const plan = planTraktAccountAction(current, action);
    if (!plan) {
      outcome = 'unchanged';
      return;
    }
    const operation = crypto.randomUUID();
    await update(TRAKT_ACTION_KEY, (raw) => {
      const rows = receipts(raw);
      if (rows.some((row) => row.key === key && row.outcome === 'uncertain') || rows.length >= 2000)
        throw new Error('Uncertain operation or receipt limit.');
      return [...rows, { key, operation, outcome: 'uncertain', at: now() }];
    });
    try {
      await assertAuth(auth, now);
      const send = consentFetch('tracker', transport);
      const { response } = await send.json(BASE + plan.path, {
        method: plan.method,
        headers: headers(auth.access, true),
        body: JSON.stringify(plan.body),
      });
      if (!response.ok) return;
      const after = await inspectTarget(auth, expected.target, now, transport);
      if (after.accountId !== current.accountId) return;
      const matches =
        action.kind === 'rating'
          ? action.value === 0
            ? after.rating === undefined
            : after.rating === action.value
          : after.favourite === action.value;
      if (!matches) return;
      await update(TRAKT_ACTION_KEY, (raw) =>
        receipts(raw).map((row) =>
          row.operation === operation ? { ...row, outcome: 'confirmed' } : row,
        ),
      );
      outcome = 'confirmed';
    } catch {
      /* no retry; a definite readback is required to confirm */
    }
  });
  return outcome;
}
