import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readiness } from './production-readiness.mjs';

const clients = Object.fromEntries(
  ['trakt', 'simkl', 'anilist', 'mal'].map((name) => [name, { clientId: 'public-' + name }]),
);
const env = Object.fromEntries(
  [
    'CHROME_PUBLISHER_ID',
    'CHROME_EXTENSION_ID',
    'CHROME_CLIENT_ID',
    'CHROME_CLIENT_SECRET',
    'CHROME_REFRESH_TOKEN',
    'AMO_EXTENSION_ID',
    'AMO_JWT_ISSUER',
    'AMO_JWT_SECRET',
    'RELEASE_POLICY_JSON',
  ].map((name) => [name, 'private-fixture-value']),
);

test('missing registrations and credentials block publication without exposing values', () => {
  const report = readiness({}, {});
  assert.equal(report.ready, false);
  assert.equal(report.registrations.length, 4);
  assert.equal(report.credentials.length, 8);
  assert(report.registrations.every((row) => row.status === 'MISSING_CLIENT_ID'));
});

test('only configured public registrations and all store inputs pass preflight', () => {
  const report = readiness(clients, env);
  assert.equal(report.ready, true);
  assert(!JSON.stringify(report).includes('private-fixture-value'));
  assert(!JSON.stringify(report).includes('public-trakt'));
  for (const name of Object.keys(env)) {
    assert.equal(readiness(clients, { ...env, [name]: 'REPLACE_ME' }).ready, false);
  }
});

test('legacy embedded secrets cannot pass production release preflight', () => {
  const legacy = { ...clients, trakt: { ...clients.trakt, clientSecret: 'secret-fixture' } };
  const report = readiness(legacy, env);
  assert.equal(report.ready, false);
  assert.equal(report.registrations[0].status, 'EMBEDDED_SECRET');
  assert(!JSON.stringify(report).includes('secret-fixture'));
  assert.equal(readiness({ ...clients, mal: { clientId: '  ' } }, env).ready, false);
});
