import assert from 'node:assert/strict';
import { test } from 'node:test';
import { verifyDispatch } from './release-dispatch.mjs';

const base = {
  GITHUB_EVENT_NAME: 'workflow_dispatch',
  GITHUB_REF: 'refs/heads/master',
  GITHUB_REPOSITORY_OWNER: 'owner',
  GITHUB_ACTOR: 'owner',
  VERSION: '1.0.0',
  DRAFT: 'true',
};

test('accept exact owner release and explicitly selected store', () => {
  verifyDispatch(base, '1.0.0');
  verifyDispatch({ ...base, CHROME: 'true' }, '1.0.0');
});

test('reject wrong version, owner, event, ref and missing draft', () => {
  for (const changes of [
    { VERSION: '1.0.1' },
    { VERSION: 'v1.0.0' },
    { GITHUB_ACTOR: 'other' },
    { GITHUB_EVENT_NAME: 'pull_request' },
    { GITHUB_REF: 'refs/heads/feature' },
    { CHROME: 'true', DRAFT: 'false' },
    { FIREFOX: 'true', DRAFT: 'false' },
  ])
    assert.throws(() => verifyDispatch({ ...base, ...changes }, '1.0.0'));
  assert.throws(() => verifyDispatch(base, '1.0.0-rc.1'));
});

test('tag push is a matching-version certification trigger only', () => {
  verifyDispatch({ GITHUB_EVENT_NAME: 'push', GITHUB_REF: 'refs/tags/v1.0.0' }, '1.0.0');
  assert.throws(() =>
    verifyDispatch({ GITHUB_EVENT_NAME: 'push', GITHUB_REF: 'refs/tags/v1.0.1' }, '1.0.0'),
  );
});
