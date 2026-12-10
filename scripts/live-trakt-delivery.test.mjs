import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runDelivery } from './live-trakt-delivery.mjs';

const env = {
  CI_TRAKT_WRITE_APPROVAL: 'dedicated-account-history-and-remove',
  CI_TRAKT_EXPECTED_USERNAME: 'fixture',
  CI_TRAKT_TEST_MOVIE_ID: '55',
  CI_TRAKT_ACCESS_TOKEN: 'fixture-token',
  CI_TRAKT_CLIENT_ID: 'fixture-client',
};
const now = () => 1800000000000;

function fixture(options = {}) {
  let rows = options.existing ? [{ id: 99 }] : [];
  const writes = [];
  const send = async (url, init) => {
    assert.equal(new URL(url).origin, 'https://api.trakt.tv');
    assert.equal(init.redirect, 'error');
    const path = new URL(url).pathname;
    if (path === '/users/settings')
      return Response.json({ user: { username: options.account ?? 'fixture' } });
    if (path === '/sync/history/movies/55') return Response.json(rows);
    const body = JSON.parse(init.body);
    writes.push({ path, body });
    if (path === '/sync/history') {
      rows = [
        {
          id: 123,
          movie: { ids: { trakt: 55 } },
          watched_at: body.movies[0].watched_at,
        },
      ];
      if (options.ambiguous) throw new Error('lost acknowledgement');
      if (options.foreign) rows.push({ id: 999 });
      return Response.json({ added: { movies: 1 } });
    }
    assert.equal(path, '/sync/history/remove');
    assert.deepEqual(body, { ids: [123] });
    if (options.cleanupFails) return new Response('', { status: 500 });
    rows = [];
    return Response.json({ deleted: { movies: 1 } });
  };
  return { send, writes };
}

test('requires explicit approval and complete dedicated account configuration', async () => {
  const result = await runDelivery({}, () => assert.fail('network'), now);
  assert.equal(result.status, 'BLOCKED');
});

test('verifies one history event and removes only its exact ID', async () => {
  const { send, writes } = fixture();
  assert.deepEqual(await runDelivery(env, send, now), {
    status: 'PASS',
    phase: 'verified-and-removed',
    removed: true,
  });
  assert.equal(writes.length, 2);
  assert.deepEqual(writes[1].body, { ids: [123] });
});

test('wrong account or preexisting history cannot dispatch a mutation', async () => {
  for (const options of [{ account: 'other' }, { existing: true }]) {
    const { send, writes } = fixture(options);
    assert.notEqual((await runDelivery(env, send, now)).status, 'PASS');
    assert.deepEqual(writes, []);
  }
});

test('lost acknowledgement is cleaned up but never certified or replayed', async () => {
  const { send, writes } = fixture({ ambiguous: true });
  assert.deepEqual(await runDelivery(env, send, now), {
    status: 'FAIL',
    phase: 'delivery-unconfirmed',
    removed: true,
  });
  assert.equal(writes.length, 2);
});

test('ambiguous identity or rejected cleanup requires manual reconciliation', async () => {
  for (const options of [{ foreign: true }, { cleanupFails: true }]) {
    const { send, writes } = fixture(options);
    assert.deepEqual(await runDelivery(env, send, now), {
      status: 'FAIL',
      phase: 'manual-reconciliation-required',
    });
    assert.equal(writes.length, options.foreign ? 1 : 2);
  }
});
