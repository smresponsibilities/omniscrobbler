import assert from 'node:assert/strict';
import { test } from 'node:test';
import { probe } from './live-provider-readiness.mjs';

const env = {
  CI_TRAKT_CLIENT_ID: 'fixture-id',
  CI_TRAKT_ACCESS_TOKEN: 'fixture-token',
  CI_ANILIST_ACCESS_TOKEN: 'fixture-anilist',
};

test('missing credentials fail closed without network access', async () => {
  for (const name of ['trakt', 'anilist']) {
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
    assert.equal(init.credentials, 'omit');
    return Response.json({ user: { username: 'private fixture' } });
  });
  assert.deepEqual(result, { name: 'trakt', status: 'PASS', identity: 'UNVERIFIED' });
});

test('AniList uses a Viewer query and never a mutation', async () => {
  const result = await probe('anilist', env, async (url, init) => {
    assert.equal(url, 'https://graphql.anilist.co');
    assert.equal(init.method, 'POST');
    assert.equal(init.redirect, 'error');
    assert.equal(init.credentials, 'omit');
    assert.equal(init.headers.Authorization, 'Bearer fixture-anilist');
    assert.deepEqual(JSON.parse(init.body), { query: 'query { Viewer { id } }' });
    return Response.json({ data: { Viewer: { id: 123 } } });
  });
  assert.deepEqual(result, { name: 'anilist', status: 'PASS', identity: 'UNVERIFIED' });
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

test('dedicated account binding distinguishes match, mismatch and missing identity', async () => {
  for (const [name, key, value, body] of [
    ['anilist', 'CI_ANILIST_EXPECTED_USER_ID', '123', { data: { Viewer: { id: 123 } } }],
    ['trakt', 'CI_TRAKT_EXPECTED_USERNAME', 'fixture-user', { user: { username: 'fixture-user' } }],
  ]) {
    const send = async () => Response.json(body);
    assert.deepEqual(await probe(name, { ...env, [key]: value }, send), {
      name,
      status: 'PASS',
      identity: 'MATCH',
    });
    assert.deepEqual(await probe(name, { ...env, [key]: 'other-account' }, send), {
      name,
      status: 'FAIL',
      identity: 'MISMATCH',
    });
    assert.deepEqual(await probe(name, env, send), {
      name,
      status: 'PASS',
      identity: 'UNVERIFIED',
    });
  }
});

test('AniList rejects invalid identities and unauthorized or expired-token responses', async () => {
  for (const id of [0, -1, '123', 1.5, null]) {
    const result = await probe('anilist', env, async () =>
      Response.json({ data: { Viewer: { id } } }),
    );
    assert.deepEqual(result, { name: 'anilist', status: 'FAIL' });
  }
  for (const status of [401, 403, 429]) {
    const result = await probe('anilist', env, async () =>
      new Response('sensitive fixture detail', { status }),
    );
    assert.deepEqual(result, { name: 'anilist', status: 'FAIL', httpStatus: status });
  }
});
