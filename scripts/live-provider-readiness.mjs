import { pathToFileURL } from 'node:url';

const providers = {
  trakt: {
    keys: ['CI_TRAKT_CLIENT_ID', 'CI_TRAKT_ACCESS_TOKEN'],
    url: 'https://api.trakt.tv/users/settings',
    request: (env) => ({
      headers: {
        Authorization: 'Bearer ' + env.CI_TRAKT_ACCESS_TOKEN,
        'trakt-api-key': env.CI_TRAKT_CLIENT_ID,
        'trakt-api-version': '2',
      },
    }),
    identityKey: 'CI_TRAKT_EXPECTED_USERNAME',
    identity: (body) => body?.user?.username,
    valid: (body) => typeof body?.user?.username === 'string' && !!body.user.username.trim(),
  },
  anilist: {
    keys: ['CI_ANILIST_ACCESS_TOKEN'],
    url: 'https://graphql.anilist.co',
    request: (env) => ({
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + env.CI_ANILIST_ACCESS_TOKEN,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ query: 'query { Viewer { id } }' }),
    }),
    identityKey: 'CI_ANILIST_EXPECTED_USER_ID',
    identity: (body) => String(body.data.Viewer.id),
    valid: (body) =>
      !body?.errors?.length &&
      Number.isSafeInteger(body?.data?.Viewer?.id) &&
      body.data.Viewer.id > 0,
  },
};

/** Read-only authenticated smoke test. Never return account data or provider error bodies. */
export async function probe(name, env, send = fetch) {
  if (!Object.hasOwn(providers, name)) throw new Error('Unknown provider');
  const provider = providers[name];
  if (provider.keys.some((key) => !env[key]?.trim())) return { name, status: 'BLOCKED' };
  try {
    const response = await send(provider.url, {
      ...provider.request(env),
      redirect: 'error',
      credentials: 'omit',
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) return { name, status: 'FAIL', httpStatus: response.status };
    const body = await response.json();
    if (!provider.valid(body)) return { name, status: 'FAIL' };
    const expected = env[provider.identityKey]?.trim();
    if (!expected) return { name, status: 'PASS', identity: 'UNVERIFIED' };
    return provider.identity(body) === expected
      ? { name, status: 'PASS', identity: 'MATCH' }
      : { name, status: 'FAIL', identity: 'MISMATCH' };
  } catch {
    return { name, status: 'FAIL' };
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const selection = process.argv[2];
  if (!['trakt', 'anilist', 'both'].includes(selection)) throw new Error('Invalid selection');
  const names = selection === 'both' ? ['trakt', 'anilist'] : [selection];
  for (const name of names) {
    const result = await probe(name, process.env);
    console.log(JSON.stringify(result));
    if (result.status !== 'PASS') process.exitCode = 1;
  }
}
