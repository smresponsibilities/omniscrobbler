import type { NowPlayingAuthorization } from '../types';

/** Legacy credential snapshots get a stable binding until explicit connection generations exist. */
export async function accountIdentityFor(
  config: Record<string, unknown> | undefined,
): Promise<string | undefined> {
  if (!config || !Object.keys(config).length) return undefined;
  if (typeof config.accountId === 'string' && config.accountId.trim()) return config.accountId;
  const sorted = Object.fromEntries(
    Object.entries(config).sort(([left], [right]) => left.localeCompare(right)),
  );
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(JSON.stringify(sorted)),
  );
  const hex = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join(
    '',
  );
  return `legacy:${hex}`;
}

/** No now-playing status request was attempted; the worker can abandon its claim. */
export class NowPlayingNotSent extends Error {
  constructor() {
    super('Now playing scope changed before sending.');
    this.name = 'NowPlayingNotSent';
  }
}

/** Share the same account and policy fence at both fixed-provider status transports. */
export function nowPlayingRequestFence(authorization?: NowPlayingAuthorization) {
  let attempted = false;
  const refuse = () => {
    if (!attempted) throw new NowPlayingNotSent();
    // A real status request happened. Do not clear its receipt or authorize a retry.
    throw new Error('Now playing scope changed after an attempted dispatch.');
  };
  return {
    async check() {
      if (authorization && !(await authorization.stillAllowed().catch(() => false))) refuse();
    },
    async accountFor(config: Record<string, unknown> | undefined) {
      const current = await accountIdentityFor(config);
      if (authorization && authorization.accountId !== current) refuse();
      return current;
    },
    beginStatusRequest() {
      attempted = true;
    },
  };
}
