import assert from 'node:assert/strict';
import { test } from 'node:test';
import { anilistDenied, probe } from './live-provider-readiness.mjs';

const env = {
  CI_TRAKT_CLIENT_ID: 'fixture-id',
  CI_TRAKT_ACCESS_TOKEN: 'fixture-token',
  CI_ANILIST_ACCESS_TOKEN: 'fixture-anilist',
};

test('missing credentials fail closed without network access', async () => {
  for (const name of ['trakt', 'anilist', 'mal', 'hardcover', 'listenbrainz', 'simkl']) {
    const result = await probe(name, {}, () => assert.fail('Unexpected request'));
    assert.deepEqual(result, { name, status: 'BLOCKED' });
  }
});

test('Trakt uses only the fixed authenticated read endpoint', async () => {
  const result = await probe('trakt', env, async (url, init) => {
    assert.equal(url, 'https://api.trakt.tv/users/settings');
    assert.equal(init.method, undefined);
    assert.equal(init.headers.Authorization, 'Bearer fixture-token');
    assert.equal(init.headers['trakt-api-key'], 'fixture-id');
    assert.equal(init.redirect, 'error');
    return Response.json({ user: { username: 'private fixture' } });
  });
  assert.deepEqual(result, { name: 'trakt', status: 'PASS' });
});

test('AniList uses a Viewer query and never a mutation', async () => {
  const result = await probe('anilist', env, async (url, init) => {
    assert.equal(url, 'https://graphql.anilist.co');
    assert.equal(init.method, 'POST');
    assert.equal(init.redirect, 'error');
    assert.equal(init.headers.Authorization, 'Bearer fixture-anilist');
    assert.deepEqual(JSON.parse(init.body), { query: 'query { Viewer { id } }' });
    return Response.json({ data: { Viewer: { id: 123 } } });
  });
  assert.deepEqual(result, { name: 'anilist', status: 'PASS' });
});

test('HTTP errors are redacted and not retried', async () => {
  for (const status of [401, 403, 429, 500]) {
    let calls = 0;
    const result = await probe('trakt', env, async () => {
      calls++;
      return new Response('private token or account detail', { status });
    });
    assert.deepEqual(result, { name: 'trakt', status: 'FAIL', httpStatus: status });
    assert.equal(calls, 1);
  }
});

test('malformed, GraphQL errors and thrown failures never pass or expose content', async () => {
  for (const body of [{}, { data: { Viewer: { id: 1 } }, errors: [{ message: 'private' }] }]) {
    assert.deepEqual(await probe('anilist', env, async () => Response.json(body)), {
      name: 'anilist',
      status: 'FAIL',
    });
  }
  assert.deepEqual(
    await probe('trakt', env, async () => {
      throw new Error('private');
    }),
    { name: 'trakt', status: 'FAIL' },
  );
  await assert.rejects(probe('__proto__', env), /Unknown provider/);
});

test('AniList negative control never uses the account token and rejects identity exposure', async () => {
  for (const status of [401, 403, 429, 500]) {
    const result = await anilistDenied(async (url, init) => {
      assert.equal(url, 'https://graphql.anilist.co');
      assert.equal(init.headers.Authorization, 'Bearer invalid-ci-negative-control');
      assert.equal(init.redirect, 'error');
      return new Response('private response', { status });
    });
    assert.equal(result.status, status === 401 || status === 403 ? 'PASS' : 'FAIL');
  }
  assert.equal(
    (await anilistDenied(async () => Response.json({ data: { Viewer: { id: 1 } } }))).status,
    'FAIL',
  );
  assert.equal(
    (await anilistDenied(async () => Response.json({ errors: [{ message: 'denied' }] }))).status,
    'PASS',
  );
});

test('MAL and Hardcover use fixed read-only identity requests and redact account data', async () => {
  const credentials = {
    CI_MAL_ACCESS_TOKEN: 'fixture-mal',
    CI_HARDCOVER_API_TOKEN: 'fixture-hardcover',
  };
  assert.deepEqual(
    await probe('mal', credentials, async (url, init) => {
      assert.equal(url, 'https://api.myanimelist.net/v2/users/@me');
      assert.equal(init.method, undefined);
      assert.equal(init.headers.Authorization, 'Bearer fixture-mal');
      return Response.json({ id: 42, name: 'private fixture' });
    }),
    { name: 'mal', status: 'PASS' },
  );
  assert.deepEqual(
    await probe('hardcover', credentials, async (url, init) => {
      assert.equal(url, 'https://api.hardcover.app/v1/graphql');
      assert.equal(init.method, 'POST');
      assert.deepEqual(JSON.parse(init.body), { query: 'query Me { me { id } }' });
      assert.equal(init.headers.Authorization, 'Bearer fixture-hardcover');
      assert.equal(init.redirect, 'error');
      return Response.json({ data: { me: [{ id: 42 }] } });
    }),
    { name: 'hardcover', status: 'PASS' },
  );
  for (const body of [
    { data: { me: [] } },
    { data: { me: [{ id: 42 }, { id: 43 }] } },
    { data: { me: [{ id: 42 }] }, errors: [{ message: 'private' }] },
  ]) {
    assert.deepEqual(await probe('hardcover', credentials, async () => Response.json(body)), {
      name: 'hardcover',
      status: 'FAIL',
    });
  }
});

test('account binding rejects a valid token for the wrong identity without leaking identities', async () => {
  const reply = async () => Response.json({ data: { Viewer: { id: 42 } } });
  const credentials = { ...env, CI_ANILIST_EXPECTED_USER_ID: '43' };
  const result = await probe('anilist', credentials, reply);
  assert.deepEqual(result, { name: 'anilist', status: 'FAIL', reason: 'account-mismatch' });
  assert(!JSON.stringify(result).includes('43'));
  credentials.CI_ANILIST_EXPECTED_USER_ID = '42';
  assert.deepEqual(await probe('anilist', credentials, reply), {
    name: 'anilist',
    status: 'PASS',
    identityVerified: true,
  });
});

test('ListenBrainz validates token identity without submitting a listen', async () => {
  const credentials = {
    CI_LISTENBRAINZ_TOKEN: 'fixture-token',
    CI_LISTENBRAINZ_EXPECTED_USERNAME: 'fixture-account',
  };
  assert.deepEqual(
    await probe('listenbrainz', credentials, async (url, init) => {
      assert.equal(url, 'https://api.listenbrainz.org/1/validate-token');
      assert.equal(init.method, undefined);
      assert.equal(init.headers.Authorization, 'Token fixture-token');
      assert.equal(init.redirect, 'error');
      return Response.json({ valid: true, user_name: 'fixture-account' });
    }),
    { name: 'listenbrainz', status: 'PASS', identityVerified: true },
  );
  assert.deepEqual(
    await probe('listenbrainz', credentials, async () =>
      Response.json({ valid: false, user_name: 'fixture-account' }),
    ),
    { name: 'listenbrainz', status: 'FAIL' },
  );
});

test('SIMKL settings probe verifies exact dedicated identity and never exposes account data', async () => {
  const env = {
    CI_SIMKL_CLIENT_ID: 'fixture-client',
    CI_SIMKL_ACCESS_TOKEN: 'fixture-token',
    CI_SIMKL_EXPECTED_USER_ID: '42',
  };
  const send = async (url, init) => {
    assert.equal(url, 'https://api.simkl.com/users/settings');
    assert.equal(init.method, undefined);
    assert.equal(init.headers['simkl-api-key'], 'fixture-client');
    assert.equal(init.headers.Authorization, 'Bearer fixture-token');
    assert.equal(init.redirect, 'error');
    return Response.json({ user: { ids: { simkl: 42 }, name: 'private name' } });
  };
  assert.deepEqual(await probe('simkl', env, send), {
    name: 'simkl',
    status: 'PASS',
    identityVerified: true,
  });
  assert.deepEqual(await probe('simkl', { ...env, CI_SIMKL_EXPECTED_USER_ID: '43' }, send), {
    name: 'simkl',
    status: 'FAIL',
    reason: 'account-mismatch',
  });
  assert.deepEqual(await probe('simkl', env, async () => Response.json({ user: {} })), {
    name: 'simkl',
    status: 'FAIL',
  });
});
