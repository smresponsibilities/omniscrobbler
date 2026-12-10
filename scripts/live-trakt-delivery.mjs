import { pathToFileURL } from 'node:url';

const base = 'https://api.trakt.tv';

export async function runDelivery(env, send = fetch, now = Date.now) {
  if (env.CI_TRAKT_WRITE_APPROVAL !== 'dedicated-account-history-and-remove')
    return { status: 'BLOCKED', phase: 'explicit-approval' };
  const username = env.CI_TRAKT_EXPECTED_USERNAME?.trim();
  const movie = Number(env.CI_TRAKT_TEST_MOVIE_ID);
  if (
    !username ||
    !env.CI_TRAKT_ACCESS_TOKEN?.trim() ||
    !env.CI_TRAKT_CLIENT_ID?.trim() ||
    !Number.isSafeInteger(movie) ||
    movie <= 0
  )
    return { status: 'BLOCKED', phase: 'configuration' };
  const watched = new Date(Math.floor(now() / 1000) * 1000 - 60000).toISOString();
  async function request(path, body) {
    const response = await send(base + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        Authorization: 'Bearer ' + env.CI_TRAKT_ACCESS_TOKEN,
        'trakt-api-key': env.CI_TRAKT_CLIENT_ID,
        'trakt-api-version': '2',
        'Content-Type': 'application/json',
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw new Error('Provider request failed');
    return response.json();
  }
  async function history() {
    const rows = await request('/sync/history/movies/' + movie + '?page=1&limit=10');
    if (!Array.isArray(rows)) throw new Error('Invalid history');
    return rows;
  }
  try {
    const account = await request('/users/settings');
    if (account?.user?.username !== username)
      return { status: 'FAIL', phase: 'account-mismatch' };
    // Do not touch existing history. A dedicated account and an unwatched test title are required.
    if ((await history()).length)
      return { status: 'BLOCKED', phase: 'existing-history' };
  } catch {
    return { status: 'FAIL', phase: 'preflight' };
  }
  let confirmed = false;
  try {
    const receipt = await request('/sync/history', {
      movies: [{ ids: { trakt: movie }, watched_at: watched }],
    });
    confirmed = receipt?.added?.movies === 1 && !receipt?.not_found?.movies?.length;
  } catch {
    // Read back; never retry an ambiguous history addition.
  }
  try {
    const rows = await history();
    if (!rows.length) return { status: 'FAIL', phase: 'delivery-unconfirmed', removed: true };
    const row = rows[0];
    if (
      rows.length !== 1 ||
      row.movie?.ids?.trakt !== movie ||
      Date.parse(row.watched_at) !== Date.parse(watched) ||
      !Number.isSafeInteger(row.id) ||
      row.id <= 0
    )
      return { status: 'FAIL', phase: 'manual-reconciliation-required' };
    const receipt = await request('/sync/history/remove', { ids: [row.id] });
    if (receipt?.deleted?.movies !== 1 || (await history()).length)
      return { status: 'FAIL', phase: 'manual-reconciliation-required' };
    return {
      status: confirmed ? 'PASS' : 'FAIL',
      phase: confirmed ? 'verified-and-removed' : 'delivery-unconfirmed',
      removed: true,
    };
  } catch {
    return { status: 'FAIL', phase: 'manual-reconciliation-required' };
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = await runDelivery(process.env);
  console.log(JSON.stringify(result));
  if (result.status !== 'PASS') process.exitCode = 1;
}
