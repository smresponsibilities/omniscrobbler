import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { begin, exchange } from './trakt-pkce-contract.mjs';

const redirect = 'https://fixture.invalid/callback';
const session = () => begin('fixture-id', redirect);
const callback = (row) => redirect + '?code=fixture-code&state=' + row.state;

test('Trakt public client uses S256 and fresh state without a secret', () => {
  const first = session();
  const second = session();
  const url = new URL(first.url);
  assert.equal(url.origin, 'https://auth.trakt.tv');
  assert.equal(url.pathname, '/oauth/authorize');
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(
    url.searchParams.get('code_challenge'),
    createHash('sha256').update(first.verifier).digest('base64url'),
  );
  assert.equal(url.searchParams.has('client_secret'), false);
  assert.equal(url.searchParams.has('code_verifier'), false);
  assert.notEqual(first.verifier, second.verifier);
  assert.notEqual(first.state, second.state);
  assert.throws(() => begin('fixture-id', 'http://localhost/callback'));
});

test('Trakt rejects mismatched callback and state without network', async () => {
  const row = session();
  for (const target of [
    'https://other.invalid/callback?code=x&state=' + row.state,
    redirect + '?code=x&state=wrong',
    callback(row) + '&code=duplicate',
    callback(row) + '&error=access_denied',
  ]) {
    await assert.rejects(exchange(row, target, () => assert.fail('Unexpected request')));
  }
});

test('Trakt exchange consumes verifier once and redacts rejected responses', async () => {
  const row = session();
  const target = callback(row);
  const verifier = row.verifier;
  await assert.rejects(
    exchange(row, target, async (url, init) => {
      assert.equal(url, 'https://auth.trakt.tv/oauth/token');
      assert.equal(init.redirect, 'error');
      const body = JSON.parse(init.body);
      assert.equal(body.code_verifier, verifier);
      assert.equal(body.client_id, 'fixture-id');
      assert.equal(Object.hasOwn(body, 'client_secret'), false);
      return new Response('private response', { status: 401 });
    }),
    /^Error: Trakt token exchange rejected: 401$/,
  );
  assert.equal(row.verifier, '');
  await assert.rejects(exchange(row, target, () => assert.fail('Unexpected replay')));
});

test('Trakt accepts well-formed token response and rejects malformed tokens', async () => {
  const row = session();
  const tokens = { access_token: 'fixture', refresh_token: 'refresh', expires_in: 604800 };
  assert.deepEqual(
    await exchange(row, callback(row), async () => Response.json(tokens)),
    tokens,
  );
  const invalid = session();
  await assert.rejects(
    exchange(invalid, callback(invalid), async () => Response.json({ access_token: 'x' })),
    /Invalid Trakt token response/,
  );
});
