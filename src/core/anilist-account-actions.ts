import { browser } from 'wxt/browser';
import { get, update, withStorageLock } from './storage';
import { consentFetch } from './data-consent';

const ORIGIN = 'https://graphql.anilist.co';
export const ACCOUNT_ACTION_KEY = 'account-actions:anilist:v1';
export interface AccountTarget {
  id: number;
  kind: 'anime' | 'manga';
}
export interface AccountPreview {
  target: AccountTarget;
  accountId: number;
  account: string;
  favourite: boolean;
  entryId?: number;
  score?: number;
}
export type AccountAction =
  { kind: 'score'; value: number } | { kind: 'favourite'; value: boolean };
interface Receipt {
  key: string;
  operation: string;
  outcome: 'uncertain' | 'confirmed';
  at: number;
}
function validId(value: unknown): value is number {
  return (
    typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= 2147483647
  );
}
function validTarget(target: AccountTarget) {
  if (!validId(target.id) || !['anime', 'manga'].includes(target.kind))
    throw new Error('Invalid AniList identity.');
}
export function accountPreview(raw: unknown, target: AccountTarget): AccountPreview {
  validTarget(target);
  const data = raw as {
    Viewer?: { id?: unknown; name?: unknown };
    Media?: {
      id?: unknown;
      type?: unknown;
      isFavourite?: unknown;
      mediaListEntry?: { id?: unknown; score?: unknown } | null;
    };
  } | null;
  const viewer = data?.Viewer;
  const media = data?.Media;
  if (
    !validId(viewer?.id) ||
    typeof viewer?.name !== 'string' ||
    !viewer.name.trim() ||
    viewer.name.length > 200 ||
    media?.id !== target.id ||
    media.type !== target.kind.toUpperCase() ||
    typeof media.isFavourite !== 'boolean' ||
    media.mediaListEntry === undefined
  )
    throw new Error('Account or media identity could not be verified.');
  const entry = media.mediaListEntry;
  if (
    entry !== null &&
    (!validId(entry.id) ||
      typeof entry.score !== 'number' ||
      !Number.isFinite(entry.score) ||
      entry.score < 0 ||
      entry.score > 100)
  )
    throw new Error('Invalid list entry.');
  return {
    target,
    accountId: viewer.id,
    account: viewer.name,
    favourite: media.isFavourite,
    ...(entry ? { entryId: entry.id as number, score: entry.score as number } : {}),
  };
}
export function planAccountAction(preview: AccountPreview, action: AccountAction) {
  validTarget(preview.target);
  if (action.kind === 'score') {
    if (
      !validId(preview.entryId) ||
      !Number.isInteger(action.value) ||
      action.value < 0 ||
      action.value > 10
    )
      throw new Error('Rating requires an existing list entry and a score from 0 to 10.');
    if (preview.score === action.value * 10) return undefined;
    return {
      query:
        'mutation($id:Int,$score:Int){SaveMediaListEntry(id:$id,scoreRaw:$score){id mediaId score(format:POINT_100)}}',
      variables: { id: preview.entryId, score: action.value * 10 },
    };
  }
  if (action.kind !== 'favourite' || typeof action.value !== 'boolean')
    throw new Error('Invalid action.');
  if (preview.favourite === action.value) return undefined;
  const field = preview.target.kind === 'anime' ? 'animeId' : 'mangaId';
  return {
    query:
      'mutation($id:Int){ToggleFavourite(' +
      field +
      ':$id){' +
      preview.target.kind +
      '{pageInfo{total}}}}',
    variables: { id: preview.target.id },
  };
}
function receipts(raw: unknown): Receipt[] {
  if (raw === undefined || raw === null) return [];
  if (
    !Array.isArray(raw) ||
    raw.length > 2000 ||
    raw.some(
      (r) =>
        !r ||
        typeof r.key !== 'string' ||
        typeof r.operation !== 'string' ||
        !['confirmed', 'uncertain'].includes(r.outcome) ||
        !Number.isSafeInteger(r.at),
    )
  )
    throw new Error('Invalid account receipts.');
  return raw;
}
async function token() {
  if (!(await browser.permissions.contains({ origins: [ORIGIN + '/*'] })))
    throw new Error('AniList permission required.');
  const auth = await get('backends:anilist');
  if (
    typeof auth?.accessToken !== 'string' ||
    !auth.accessToken ||
    (typeof auth.expiresAt === 'number' && auth.expiresAt <= Date.now())
  )
    throw new Error('Connect AniList first.');
  return auth.accessToken;
}
async function gql(
  access: string,
  query: string,
  variables: Record<string, unknown>,
  read: boolean,
) {
  if ((await token()) !== access) throw new Error('Connected account changed.');
  const { response, body } = await consentFetch('tracker').json(
    ORIGIN,
    {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + access, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, variables }),
    },
    read,
  );
  const result = body as { data?: unknown; errors?: unknown[] } | null;
  if (!response.ok || result?.errors?.length || !result?.data)
    throw new Error('AniList request not confirmed.');
  return result.data;
}
async function inspect(target: AccountTarget, access: string) {
  validTarget(target);
  return accountPreview(
    await gql(
      access,
      'query($id:Int){Viewer{id name} Media(id:$id){id type isFavourite mediaListEntry{id score(format:POINT_100)}}}',
      { id: target.id },
      true,
    ),
    target,
  );
}
export async function inspectAccountAction(target: AccountTarget) {
  return inspect(target, await token());
}
export async function applyAccountAction(
  expected: AccountPreview,
  action: AccountAction,
): Promise<'unchanged' | 'confirmed' | 'uncertain'> {
  if (typeof navigator === 'undefined' || typeof navigator.locks?.request !== 'function')
    throw new Error('Cross-context locking required.');
  let outcome: 'unchanged' | 'confirmed' | 'uncertain' = 'uncertain';
  await withStorageLock('anilist-account-actions', async () => {
    const access = await token();
    const current = await inspect(expected.target, access);
    if (JSON.stringify(current) !== JSON.stringify(expected))
      throw new Error('Account or current value changed. Refresh and review again.');
    const key = [current.accountId, current.target.kind, current.target.id, action.kind].join(':');
    if (
      receipts(await get(ACCOUNT_ACTION_KEY)).some(
        (row) => row.key === key && row.outcome === 'uncertain',
      )
    )
      throw new Error(
        'Previous outcome uncertain. Inspect the provider; no repeated mutation allowed.',
      );
    const plan = planAccountAction(current, action);
    if (!plan) {
      outcome = 'unchanged';
      return;
    }
    const operation = crypto.randomUUID();
    await update(ACCOUNT_ACTION_KEY, (raw) => {
      const rows = receipts(raw);
      if (rows.some((row) => row.key === key && row.outcome === 'uncertain') || rows.length >= 2000)
        throw new Error('Uncertain operation or receipt limit.');
      return [...rows, { key, operation, outcome: 'uncertain', at: Date.now() }];
    });
    try {
      const response = await gql(access, plan.query, plan.variables, false);
      if (action.kind === 'score') {
        const entry = (
          response as { SaveMediaListEntry?: { id?: unknown; mediaId?: unknown; score?: unknown } }
        ).SaveMediaListEntry;
        if (
          !entry ||
          entry.id !== current.entryId ||
          entry.mediaId !== current.target.id ||
          entry.score !== action.value * 10
        )
          return;
      }
      const after = await inspect(current.target, access);
      if (
        after.accountId !== current.accountId ||
        (action.kind === 'score'
          ? after.entryId !== current.entryId || after.score !== action.value * 10
          : after.favourite !== action.value)
      )
        return;
      await update(ACCOUNT_ACTION_KEY, (raw) =>
        receipts(raw).map((row) =>
          row.operation === operation ? { ...row, outcome: 'confirmed' } : row,
        ),
      );
      outcome = 'confirmed';
    } catch {
      /* no retry, including delayed favourite readback */
    }
  });
  return outcome;
}
