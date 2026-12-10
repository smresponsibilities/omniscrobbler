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
    identity: (body) => body.user.username,
    expected: 'CI_TRAKT_EXPECTED_USERNAME',
  },
  simkl: {
    keys: ['CI_SIMKL_CLIENT_ID', 'CI_SIMKL_ACCESS_TOKEN'],
    url: 'https://api.simkl.com/users/settings',
    request: (env) => ({
      headers: {
        Authorization: 'Bearer ' + env.CI_SIMKL_ACCESS_TOKEN,
        'simkl-api-key': env.CI_SIMKL_CLIENT_ID,
        'Content-Type': 'application/json',
      },
    }),
    valid: (body) => Number.isSafeInteger(body?.user?.ids?.simkl) && body.user.ids.simkl > 0,
    identity: (body) => String(body.user.ids.simkl),
    expected: 'CI_SIMKL_EXPECTED_USER_ID',
  },
  listenbrainz: {
    keys: ['CI_LISTENBRAINZ_TOKEN'],
    url: 'https://api.listenbrainz.org/1/validate-token',
    request: (env) => ({
      headers: { Authorization: 'Token ' + env.CI_LISTENBRAINZ_TOKEN },
    }),
    valid: (body) =>
      body?.valid === true && typeof body.user_name === 'string' && !!body.user_name.trim(),
    identity: (body) => body.user_name,
    expected: 'CI_LISTENBRAINZ_EXPECTED_USERNAME',
  },
  mal: {
    keys: ['CI_MAL_ACCESS_TOKEN'],
    url: 'https://api.myanimelist.net/v2/users/@me',
    request: (env) => ({
      headers: { Authorization: 'Bearer ' + env.CI_MAL_ACCESS_TOKEN },
    }),
    valid: (body) => Number.isSafeInteger(body?.id) && body.id > 0,
    identity: (body) => String(body.id),
    expected: 'CI_MAL_EXPECTED_USER_ID',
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
    identity: (body) => String(body.data.me[0].id),
    expected: 'CI_HARDCOVER_EXPECTED_USER_ID',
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
    valid: (body) =>
      !body?.errors?.length &&
      Number.isSafeInteger(body?.data?.Viewer?.id) &&
      body.data.Viewer.id > 0,
    identity: (body) => String(body.data.Viewer.id),
    expected: 'CI_ANILIST_EXPECTED_USER_ID',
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
    if (!provider.valid(body)) return { name, status: 'FAIL' };
    const expected = env[provider.expected]?.trim();
    if (expected && provider.identity(body) !== expected)
      return { name, status: 'FAIL', reason: 'account-mismatch' };
    return expected ? { name, status: 'PASS', identityVerified: true } : { name, status: 'PASS' };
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
  if (!['all', 'both', ...Object.keys(providers)].includes(selection))
    throw new Error('Invalid selection');
  const names =
    selection === 'all'
      ? Object.keys(providers)
      : selection === 'both'
        ? ['trakt', 'anilist']
        : [selection];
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
