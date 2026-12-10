import { pathToFileURL } from 'node:url';

const endpoint = 'https://graphql.anilist.co';
const readQuery =
  'query ($id: Int) { Viewer { id } Media(id: $id) { id type episodes mediaListEntry { id progress status } } }';
const writeQuery =
  'mutation ($id: Int, $progress: Int) { SaveMediaListEntry(id: $id, progress: $progress) { id progress status } }';

function positive(raw) {
  return typeof raw === 'string' && /^[1-9][0-9]{0,9}$/.test(raw) && Number(raw) <= 2147483647
    ? Number(raw)
    : undefined;
}

// This opt-in canary uses an existing, dedicated anime list entry. It never creates entries,
// completes titles, guesses an account or retries an ambiguous mutation.
export async function runDelivery(env, send = fetch) {
  const account = positive(env.CI_ANILIST_EXPECTED_USER_ID);
  const media = positive(env.CI_ANILIST_TEST_MEDIA_ID);
  const token = env.CI_ANILIST_ACCESS_TOKEN;
  if (env.CI_ANILIST_WRITE_APPROVAL !== 'dedicated-account-progress-and-restore')
    return { status: 'BLOCKED', phase: 'explicit-approval' };
  if (!account || !media || !token?.trim()) return { status: 'BLOCKED', phase: 'configuration' };
  async function gql(query, variables) {
    const response = await send(endpoint, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, variables }),
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw new Error('provider-http-failure');
    const body = await response.json();
    if (!body?.data || body.errors?.length) throw new Error('provider-response-failure');
    return body.data;
  }
  async function read() {
    const data = await gql(readQuery, { id: media });
    const row = data.Media?.mediaListEntry;
    if (
      data.Viewer?.id !== account ||
      data.Media?.id !== media ||
      data.Media?.type !== 'ANIME' ||
      !Number.isSafeInteger(data.Media.episodes) ||
      !Number.isSafeInteger(row?.id) ||
      row.id <= 0 ||
      row.status !== 'CURRENT' ||
      !Number.isSafeInteger(row.progress) ||
      row.progress < 0 ||
      row.progress >= data.Media.episodes
    )
      throw new Error('identity-or-entry-mismatch');
    return { id: row.id, progress: row.progress, episodes: data.Media.episodes };
  }
  let initial;
  try {
    initial = await read();
    if (initial.progress + 1 >= initial.episodes)
      return { status: 'BLOCKED', phase: 'would-complete-title' };
  } catch {
    return { status: 'FAIL', phase: 'preflight' };
  }
  const target = initial.progress + 1;
  const matches = (row, progress) => row.id === initial.id && row.progress === progress;
  async function write(progress) {
    const data = await gql(writeQuery, { id: initial.id, progress });
    const row = data.SaveMediaListEntry;
    if (!row || !matches(row, progress) || row.status !== 'CURRENT')
      throw new Error('receipt-mismatch');
  }
  let delivered = false;
  try {
    await write(target);
    delivered = matches(await read(), target);
  } catch {
    // Reconcile by reading; never replay the original mutation.
  }
  try {
    const current = await read();
    if (matches(current, initial.progress))
      return { status: 'FAIL', phase: 'delivery-unconfirmed', restored: true };
    if (!matches(current, target))
      return { status: 'FAIL', phase: 'manual-reconciliation-required' };
    await write(initial.progress);
    if (!matches(await read(), initial.progress))
      return { status: 'FAIL', phase: 'manual-reconciliation-required' };
    return {
      status: delivered ? 'PASS' : 'FAIL',
      phase: delivered ? 'verified-and-restored' : 'delivery-unconfirmed',
      restored: true,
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
