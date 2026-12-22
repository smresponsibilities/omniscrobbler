import { get, set, withStorageLock } from '../core/storage';
import { browser } from 'wxt/browser';
import { HttpError } from '../core/queue';
import { accountIdentityFor } from '../core/account-identity';

export type OAuthTokens = {
  accessToken: string;
  refreshToken?: string;
  expiresAt?: number;
  accountId?: string;
};

export function connected(tokens: OAuthTokens | undefined, now: number): boolean {
  return Boolean(
    tokens?.accessToken &&
    (tokens.refreshToken || tokens.expiresAt === undefined || tokens.expiresAt > now),
  );
}

export function tokenResponse(body: unknown, now: number, previous?: OAuthTokens): OAuthTokens {
  if (!body || typeof body !== 'object') throw new Error('Invalid token response');
  const value = body as Record<string, unknown>;
  if (typeof value.access_token !== 'string' || !value.access_token)
    throw new Error('Missing access token');
  const expiry = value.expires_in;
  const created = value.created_at;
  return {
    accessToken: value.access_token,
    refreshToken:
      typeof value.refresh_token === 'string' && value.refresh_token
        ? value.refresh_token
        : previous?.refreshToken,
    expiresAt:
      typeof expiry === 'number' && Number.isFinite(expiry) && expiry > 0
        ? (typeof created === 'number' && Number.isFinite(created) ? created * 1000 : now) +
          expiry * 1000
        : undefined,
  };
}

/** Cross-context Web Locks where available; realm-local fallback otherwise. Re-read inside lock. */
export function tokenLifecycle(
  key: `backends:${string}`,
  now: () => number,
  refresh: (current: OAuthTokens) => Promise<OAuthTokens>,
) {
  const read = async () => (await get(key)) as OAuthTokens | undefined;
  const save = (tokens: OAuthTokens) => set(key, tokens);
  const pendingKey = `authorization-attempt:${key}`;
  const clear = () => withStorageLock(key, () => browser.storage.local.remove([key, pendingKey]));
  const beginConnection = async () => {
    const attempt = crypto.randomUUID();
    await withStorageLock(key, () => set(pendingKey, attempt));
    return attempt;
  };
  const assertConnection = async (attempt: string) => {
    if ((await get(pendingKey)) !== attempt) throw new HttpError(401, 'Authorization superseded');
  };
  const completeConnection = (tokens: OAuthTokens, attempt: string, signal?: AbortSignal) =>
    withStorageLock(key, async () => {
      signal?.throwIfAborted();
      await assertConnection(attempt);
      await save({ ...tokens, accountId: attempt });
      await browser.storage.local.remove(pendingKey);
    });
  const clearIfCurrent = (access: string, accountId: string | undefined) =>
    withStorageLock(key, async () => {
      const current = await read();
      if (current?.accessToken === access && (await accountIdentityFor(current)) === accountId)
        await browser.storage.local.remove(key);
    });
  async function authorize(rejected?: string, expectedAccountId?: string): Promise<OAuthTokens> {
    let result: OAuthTokens | undefined;
    await withStorageLock(key, async () => {
      const current = await read();
      if (!current?.accessToken) throw new HttpError(401, 'Not connected');
      if (
        expectedAccountId !== undefined &&
        (await accountIdentityFor(current)) !== expectedAccountId
      )
        throw new HttpError(401, 'Connected account changed');
      if (
        (rejected === undefined || current.accessToken !== rejected) &&
        (current.expiresAt === undefined || current.expiresAt > now())
      ) {
        result = current;
        return;
      }
      if (!current.refreshToken) throw new HttpError(401, 'Reconnect required');
      try {
        result = await refresh(current);
      } catch (error) {
        if (error instanceof HttpError && error.authFailed) {
          await browser.storage.local.remove(key);
        }
        throw error;
      }
      const accountId = await accountIdentityFor(current);
      result = { ...result, accountId };
      await save(result);
    });
    return result!;
  }
  return {
    read,
    authorize,
    clear,
    beginConnection,
    assertConnection,
    completeConnection,
    clearIfCurrent,
    save: (tokens: OAuthTokens, signal?: AbortSignal) =>
      withStorageLock(key, async () => {
        signal?.throwIfAborted();
        await save(tokens);
      }),
  };
}
