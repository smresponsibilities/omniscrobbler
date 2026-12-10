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
    valid: (body) => typeof body?.user?.username === 'string' && !!body.user.username,
  },
  mal: {
    keys: ['CI_MAL_ACCESS_TOKEN'],
    url: 'https://api.myanimelist.net/v2/users/@me',
    request: (env) => ({
      headers: { Authorization: 'Bearer ' + env.CI_MAL_ACCESS_TOKEN },
    }),
    valid: (body) => Number.isSafeInteger(body?.id) && body.id > 0,
  },
  hardcover: {
    keys: ['CI_HARDCOVER_API_TOKEN'],
    url: 'https://api.hardcover.app/v1/graphql',
    request: (env) => ({
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + env.CI_HARDCOVER_API_TOKEN,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ query: 'query Me { me { id } }' }),
    }),
    valid: (body) =>
      !body?.errors?.length &&
      Array.isArray(body?.data?.me) &&
      body.data.me.length === 1 &&
      Number.isSafeInteger(body.data.me[0]?.id) &&
      body.data.me[0].id > 0,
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
    valid: (body) => !body?.errors?.length && Number.isSafeInteger(body?.data?.Viewer?.id),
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
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) return { name, status: 'FAIL', httpStatus: response.status };
    const body = await response.json();
    return { name, status: provider.valid(body) ? 'PASS' : 'FAIL' };
  } catch {
    return { name, status: 'FAIL' };
  }
}

/** Negative control: a deliberately invalid token must not disclose an authenticated viewer. */
export async function anilistDenied(send = fetch) {
  const name = 'anilist-invalid-token';
  try {
    const response = await send('https://graphql.anilist.co', {
      ...providers.anilist.request({ CI_ANILIST_ACCESS_TOKEN: 'invalid-ci-negative-control' }),
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
    });
    if (response.status === 401 || response.status === 403) return { name, status: 'PASS' };
    if (!response.ok) return { name, status: 'FAIL', httpStatus: response.status };
    const body = await response.json();
    return {
      name,
      status: body?.errors?.length && body?.data?.Viewer == null ? 'PASS' : 'FAIL',
    };
  } catch {
    return { name, status: 'FAIL' };
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const selection = process.argv[2];
  if (!['both', ...Object.keys(providers)].includes(selection)) throw new Error('Invalid selection');
  const names = selection === 'both' ? ['trakt', 'anilist'] : [selection];
  for (const name of names) {
    const result = await probe(name, process.env);
    console.log(JSON.stringify(result));
    if (result.status !== 'PASS') process.exitCode = 1;
    if (name === 'anilist' && result.status === 'PASS') {
      const denied = await anilistDenied();
      console.log(JSON.stringify(denied));
      if (denied.status !== 'PASS') process.exitCode = 1;
    }
  }
}
