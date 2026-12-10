import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runDelivery } from './live-anilist-delivery.mjs';

const env = {
  CI_ANILIST_EXPECTED_USER_ID: '42',
  CI_ANILIST_TEST_MEDIA_ID: '55',
  CI_ANILIST_ACCESS_TOKEN: 'fixture-token',
  CI_ANILIST_WRITE_APPROVAL: 'dedicated-account-progress-and-restore',
};

function fixture(options = {}) {
  let progress = options.progress ?? 2;
  const writes = [];
  const send = async (url, init) => {
    assert.equal(url, 'https://graphql.anilist.co');
    assert.equal(init.redirect, 'error');
    assert.equal(init.headers.Authorization, 'Bearer fixture-token');
    const { query, variables } = JSON.parse(init.body);
    if (query.startsWith('query')) {
      assert.deepEqual(variables, { id: 55 });
      return Response.json({
        data: {
          Viewer: { id: options.account ?? 42 },
          Media: {
            id: 55,
            type: 'ANIME',
            episodes: 12,
            mediaListEntry: { id: 123, progress, status: 'CURRENT' },
          },
        },
      });
    }
    assert.equal(variables.id, 123);
    progress = variables.progress;
    writes.push(progress);
    if (options.lost && writes.length === 1) throw new Error('response lost');
    if (options.cleanupFails && writes.length === 2)
      return new Response('private', { status: 500 });
    return Response.json({
      data: { SaveMediaListEntry: { id: 123, progress, status: 'CURRENT' } },
    });
  };
  return { send, writes };
}

test('no writes or network without explicit approval and a dedicated identity', async () => {
  for (const change of [
    { CI_ANILIST_WRITE_APPROVAL: '' },
    { CI_ANILIST_EXPECTED_USER_ID: '' },
    { CI_ANILIST_TEST_MEDIA_ID: '0' },
  ]) {
    const result = await runDelivery({ ...env, ...change }, () => assert.fail('network'));
    assert.equal(result.status, 'BLOCKED');
  }
});

test('delivery verifies exact receipt, remote state and restoration', async () => {
  const { send, writes } = fixture();
  assert.deepEqual(await runDelivery(env, send), {
    status: 'PASS',
    phase: 'verified-and-restored',
    restored: true,
  });
  assert.deepEqual(writes, [3, 2]);
});

test('wrong account or completion risk refuses all writes', async () => {
  for (const options of [{ account: 99 }, { progress: 11 }]) {
    const { send, writes } = fixture(options);
    assert.notEqual((await runDelivery(env, send)).status, 'PASS');
    assert.deepEqual(writes, []);
  }
});

test('lost delivery acknowledgement is reconciled without replay and remains failed', async () => {
  const { send, writes } = fixture({ lost: true });
  assert.deepEqual(await runDelivery(env, send), {
    status: 'FAIL',
    phase: 'delivery-unconfirmed',
    restored: true,
  });
  assert.deepEqual(writes, [3, 2]);
});

test('ambiguous cleanup requires manual reconciliation, never blind replay', async () => {
  const { send, writes } = fixture({ cleanupFails: true });
  assert.deepEqual(await runDelivery(env, send), {
    status: 'FAIL',
    phase: 'manual-reconciliation-required',
  });
  assert.deepEqual(writes, [3, 2]);
});
