import assert from 'node:assert/strict';
import { test } from 'node:test';
import { collect, required, verdict } from './ci-certification.mjs';

const sha = 'a'.repeat(40);
const fixture = () => {
  const runs = required.map(([name, file], index) => ({
    name,
    path: '.github/workflows/' + file + '@master',
    id: index + 1,
    run_attempt: 1,
    head_sha: sha,
    head_branch: 'master',
    event: 'push',
    status: 'completed',
    conclusion: 'success',
  }));
  const steps = [
    'Run pnpm install --frozen-lockfile',
    'Lint committed source',
    'Run node --test scripts/ci-certification.test.mjs',
    'Run pnpm check',
    'Run pnpm test',
    'Run pnpm test:lab',
    'Run node --test scripts/live-provider-readiness.test.mjs',
    'Verify reviewed UI control inventory',
    'Run pnpm build',
    'Run pnpm build:firefox',
    'Lint built Firefox extension manifest',
    'Run Chromium live journeys',
    'All options screens and popup UI acceptance',
    'Real Linux media capture and Journal import',
    'Run isolated installed-extension reader journey (Linux grant setup)',
    'Real Windows GSMTC fixture and Journal import',
    'macOS Music recorder contract tests',
    'Audit installed production Firefox screens',
  ].map((name) => ({ name, status: 'completed', conclusion: 'success' }));
  const jobs = Object.fromEntries(
    required.map(([, , names], index) => [
      index + 1 + ':1',
      names.map((name) => ({
        name,
        head_sha: sha,
        status: 'completed',
        conclusion: 'success',
        steps: structuredClone(steps),
      })),
    ]),
  );
  return { runs, jobs };
};

test('six exact successful workflows and ten required jobs certify', () => {
  const { runs, jobs } = fixture();
  assert.equal(verdict(sha, runs, jobs).status, 'PASS');
});

test('missing workflows, unfinished runs and absent job evidence are not green', () => {
  const { runs, jobs } = fixture();
  assert.equal(verdict(sha, runs.slice(1), jobs).status, 'PENDING');
  runs[0].status = 'in_progress';
  assert.equal(verdict(sha, runs, jobs).status, 'PENDING');
  runs[0].status = 'completed';
  delete jobs['1:1'];
  assert.equal(verdict(sha, runs, jobs).status, 'PENDING');
});

test('same-name PR, manual dispatch and different SHA never count', () => {
  for (const override of [
    { event: 'pull_request' },
    { event: 'workflow_dispatch' },
    { head_sha: 'b'.repeat(40) },
    { head_branch: 'feature' },
    { path: '.github/workflows/other.yml@master' },
  ]) {
    const { runs, jobs } = fixture();
    Object.assign(runs[0], override);
    assert.equal(verdict(sha, runs, jobs).status, 'PENDING');
  }
});

test('a newer failed or running attempt invalidates previous success', () => {
  const { runs, jobs } = fixture();
  runs.push({ ...runs[0], id: 99, conclusion: 'failure' });
  assert.equal(verdict(sha, runs, jobs).status, 'FAIL');
  runs.at(-1).status = 'queued';
  assert.equal(verdict(sha, runs, jobs).status, 'PENDING');
  runs.pop();
  runs[0].run_attempt = 2;
  assert.equal(verdict(sha, runs, jobs).status, 'PENDING');
});

test('missing, skipped, duplicate, wrong-SHA or failed required jobs never certify', () => {
  for (const change of [
    (rows) => rows.pop(),
    (rows) => (rows[0].conclusion = 'skipped'),
    (rows) => rows.push(rows[0]),
    (rows) => (rows[0].head_sha = 'b'.repeat(40)),
    (rows) => (rows[0].conclusion = 'failure'),
  ]) {
    const { runs, jobs } = fixture();
    change(jobs['6:1']);
    assert.equal(verdict(sha, runs, jobs).status, 'FAIL');
  }
});

test('skipped native step fails even when the enclosing job succeeds', () => {
  const { runs, jobs } = fixture();
  const windows = jobs['6:1'].find((row) => row.name.includes('windows'));
  windows.steps.find((row) => row.name.includes('Real Windows')).conclusion = 'skipped';
  assert.equal(verdict(sha, runs, jobs).status, 'FAIL');
});

test('collector uses exact SHA and attempts, does not expose token or response body', async () => {
  const { runs, jobs } = fixture();
  const result = await collect(sha, 'owner/repo', 'fixture-token', async (url, init) => {
    assert.equal(init.redirect, 'error');
    assert.equal(init.headers.Authorization, 'Bearer fixture-token');
    if (url.includes('/actions/runs?')) {
      assert(url.endsWith('head_sha=' + sha));
      return Response.json({ total_count: runs.length, workflow_runs: runs });
    }
    const match = /runs\/(\d+)\/attempts\/(\d+)\/jobs/.exec(url);
    assert(match);
    const rows = jobs[match[1] + ':' + match[2]];
    return Response.json({ total_count: rows.length, jobs: rows });
  });
  assert.equal(result.status, 'PASS');
  assert(!JSON.stringify(result).includes('fixture-token'));
});

test('API failure and truncated listings fail closed', async () => {
  await assert.rejects(
    collect(
      sha,
      'owner/repo',
      'fixture-token',
      async () => new Response('private', { status: 403 }),
    ),
    /evidence request failed: 403/,
  );
  await assert.rejects(
    collect(sha, 'owner/repo', 'fixture-token', async () =>
      Response.json({ total_count: 101, workflow_runs: [] }),
    ),
    /Incomplete workflow listing/,
  );
});

test('successful jobs without exact lint or browser step evidence cannot certify', () => {
  for (const [key, step] of [
    ['1:1', 'Lint committed source'],
    ['5:1', 'Run Chromium live journeys'],
  ]) {
    const { runs, jobs } = fixture();
    const row = jobs[key][0];
    const item = row.steps.find((entry) => entry.name === step);
    item.conclusion = 'skipped';
    assert.equal(verdict(sha, runs, jobs).status, 'FAIL');
    item.conclusion = 'success';
    row.steps.push({ ...item });
    assert.equal(verdict(sha, runs, jobs).status, 'FAIL');
  }
});

test('report includes required jobs and explicit critical-step evidence', () => {
  const { runs, jobs } = fixture();
  const report = verdict(sha, runs, jobs);
  assert.equal(report.schema, 2);
  assert.equal(report.checks.flatMap((check) => check.jobs).length, 10);
  assert.equal(
    report.checks[0].jobs[0].rows[0].criticalSteps.find(
      (step) => step.name === 'Lint committed source',
    ).matches[0].conclusion,
    'success',
  );
});
