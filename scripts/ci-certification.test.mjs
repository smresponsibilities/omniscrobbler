import assert from 'node:assert/strict';
import { test } from 'node:test';
import { collect, evidenceNames, required, verdict, verifyEvidence } from './ci-certification.mjs';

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
    'Run pnpm check',
    'Run pnpm test',
    'Repeat queue and synchronization fault contracts',
    'Run pnpm test:lab',
    'Verify reviewed UI control inventory',
    'Run pnpm build',
    'Run pnpm build:firefox',
    'Lint built Firefox extension manifest',
    'Run Chromium live journeys',
    'Run GeckoDriver temporary add-on journeys',
    'All options screens and popup UI acceptance',
    'Real Linux media capture and Journal import',
    'Chromium reloads an exact ZIP without dropping the open player',
    'Run isolated installed-extension reader journey (Linux grant setup)',
    'Isolated signed Windows popup and native consent',
    'Real Windows GSMTC fixture and Journal import',
    'macOS Music recorder contract tests',
    'Audit installed production Firefox screens',
    'Exact Firefox ZIP on stock Firefox 153.0 ESR',
    'Exact Firefox ZIP consent, capture and privacy',
    'Exact Firefox ZIP Journal, Library, Learning, Sites and History',
  ].map((name) => ({ name, status: 'completed', conclusion: 'success' }));
  const jobs = Object.fromEntries(
    required.map(([, , names], index) => [
      index + 1 + ':1',
      names.map((name, jobIndex) => ({
        id: (index + 1) * 100 + jobIndex,
        name,
        head_sha: sha,
        run_id: index + 1,
        run_attempt: 1,
        status: 'completed',
        conclusion: 'success',
        steps: structuredClone(steps),
      })),
    ]),
  );
  return { runs, jobs };
};

test('six exact successful workflows with every required job certify', () => {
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
    { name: 'wrong workflow' },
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
    (rows) => (rows[0].run_id = 99),
    (rows) => (rows[0].run_attempt = 2),
    (rows) => (rows[0].steps = null),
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

test('ordinary Chromium UI success cannot substitute for isolated signed Windows consent', () => {
  for (const state of ['missing', 'skipped', 'failure', 'duplicate']) {
    const { runs, jobs } = fixture();
    const windows = jobs['6:1'].find((row) => row.name.includes('windows'));
    const name = 'Isolated signed Windows popup and native consent';
    const i = windows.steps.findIndex((row) => row.name === name);
    assert(i >= 0);
    if (state === 'missing') windows.steps.splice(i, 1);
    else if (state === 'duplicate') windows.steps.push(structuredClone(windows.steps[i]));
    else windows.steps[i].conclusion = state;
    assert.equal(verdict(sha, runs, jobs).status, 'FAIL', state);
  }
});

test('a successful Linux UI job cannot replace exact Chromium package-reload evidence', () => {
  const { runs, jobs } = fixture();
  const linux = jobs['6:1'].find((row) => row.name.includes('ubuntu-24.04'));
  const step = linux.steps.find((row) => row.name.startsWith('Chromium reloads an exact ZIP'));
  assert.equal(verdict(sha, runs, jobs).status, 'PASS');
  step.conclusion = 'skipped';
  assert.equal(verdict(sha, runs, jobs).status, 'FAIL');
});

test('modern Firefox consent and local-data evidence cannot replace one another or stock Firefox', () => {
  for (const step of [
    'Exact Firefox ZIP on stock Firefox 153.0 ESR',
    'Exact Firefox ZIP consent, capture and privacy',
    'Exact Firefox ZIP Journal, Library, Learning, Sites and History',
  ]) {
    const { runs, jobs } = fixture();
    for (const job of jobs['6:1']) job.steps = job.steps.filter(({ name }) => name !== step);
    assert.equal(verdict(sha, runs, jobs).status, 'FAIL', step);
  }
  assert(
    evidenceNames('Hosted extension acceptance', sha).includes('hosted-firefox-exact-flows-' + sha),
  );
});

test('an old Firefox floor step cannot substitute for Firefox 153 ESR proof', () => {
  const { runs, jobs } = fixture();
  const firefox = jobs['6:1'].find((row) => row.name === 'Production Firefox UI / Ubuntu');
  const step = firefox.steps.find(
    (row) => row.name === 'Exact Firefox ZIP on stock Firefox 153.0 ESR',
  );
  assert.equal(verdict(sha, runs, jobs).status, 'PASS');
  step.name = 'Exact Firefox ZIP on stock Firefox 140.0 ESR';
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

test('duplicate native step evidence is ambiguous even when both rows pass', () => {
  const { runs, jobs } = fixture();
  const row = jobs['6:1'][0];
  const step = row.steps.find(
    (item) => item.name === 'Real Linux media capture and Journal import',
  );
  assert(step);
  row.steps.push(structuredClone(step));
  assert.equal(verdict(sha, runs, jobs).status, 'FAIL');
});

test('collector rejects evidence that changes during job collection', async () => {
  const { runs, jobs } = fixture();
  let listings = 0;
  await assert.rejects(
    collect(sha, 'owner/repo', 'fixture-token', async (url) => {
      if (url.includes('/actions/runs?')) {
        const current = structuredClone(runs);
        if (++listings === 2) {
          current[0].run_attempt = 2;
          current[0].status = 'in_progress';
        }
        return Response.json({ total_count: current.length, workflow_runs: current });
      }
      const match = /runs\/(\d+)\/attempts\/(\d+)\/jobs/.exec(url);
      assert(match);
      const rows = jobs[match[1] + ':' + match[2]];
      return Response.json({ total_count: rows.length, jobs: rows });
    }),
    /Workflow evidence changed during collection/,
  );
});

test('deterministic permutations cannot hide cancelled or skipped workflow evidence', () => {
  for (let seed = 0; seed < 24; seed++) {
    const { runs, jobs } = fixture();
    const index = seed % runs.length;
    runs[index].conclusion = seed % 2 ? 'cancelled' : 'skipped';
    const offset = (seed * 7) % runs.length;
    const reordered = [...runs.slice(offset), ...runs.slice(0, offset)].reverse();
    assert.equal(verdict(sha, reordered, jobs).status, 'FAIL', 'seed=' + seed);
  }
});

test('required artifacts must be unique, unexpired, nonempty and digest-bound', () => {
  const name = 'Hosted extension acceptance';
  const rows = evidenceNames(name, sha).map((artifact, index) => ({
    name: artifact,
    id: index + 1,
    digest: 'sha256:' + 'a'.repeat(64),
    expired: false,
    size_in_bytes: 100,
  }));
  assert.equal(verifyEvidence(name, sha, rows).length, 5);
  for (const change of [
    (items) => items.pop(),
    (items) => items.push(items[0]),
    (items) => (items[1].id = items[0].id),
    (items) => (items[0].id = 0),
    (items) => (items[0].expired = true),
    (items) => (items[0].size_in_bytes = 0),
    (items) => (items[0].digest = 'unknown'),
  ]) {
    const items = structuredClone(rows);
    change(items);
    assert.throws(() => verifyEvidence(name, sha, items), /certification artifact/);
  }
});

test('strict release requires stress evidence while historical reports remain readable', () => {
  assert.deepEqual(evidenceNames('ci', sha), []);
  assert.deepEqual(evidenceNames('ci', sha, true), ['stress-contract-evidence']);
  assert.throws(() => verifyEvidence('ci', sha, [], true), /certification artifact/);
});

test('release certification never substitutes artifacts from a previous attempt', () => {
  const name = 'Hosted extension acceptance';
  const names = evidenceNames(name, sha, true);
  const rows = (attempt) =>
    names.map((name, index) => ({
      name: name + '-attempt-' + attempt,
      id: index + 1,
      digest: 'sha256:' + 'a'.repeat(64),
      expired: false,
      size_in_bytes: 100,
    }));
  assert.equal(verifyEvidence(name, sha, rows(2), true, 2).length, 5);
  assert.throws(() => verifyEvidence(name, sha, rows(1), true, 2), /certification artifact/);
  assert.throws(
    () => verifyEvidence(name, sha, [...rows(1), ...rows(2).slice(1)], true, 2),
    /certification artifact/,
  );
  assert.throws(() => verifyEvidence(name, sha, rows(1), false, 2), /certification artifact/);
  assert.equal(verifyEvidence(name, sha, rows(1), false, 1).length, 5);
});

test('partial reruns bind each artifact to the attempt of the job that produced it', async () => {
  const { runs, jobs: baseJobs } = fixture();
  const browserRun = runs.find((row) => row.name === 'CS-097b real-browser journeys');
  browserRun.run_attempt = 2;
  browserRun.run_started_at = '2026-12-22T21:24:50Z';
  const jobs = {
    ...baseJobs,
    ['5:2']: structuredClone(baseJobs['5:1']).map((row) => ({ ...row, run_attempt: 2 })),
  };
  const chromium = jobs['5:2'].find((row) => row.name === 'chromium');
  const firefox = jobs['5:2'].find((row) => row.name === 'firefox');
  chromium.started_at = '2026-12-22T21:06:02Z';
  firefox.started_at = '2026-12-22T21:25:30Z';
  const send = (firefoxAttempt) => async (url) => {
    if (url.includes('/actions/runs?'))
      return Response.json({ total_count: runs.length, workflow_runs: runs });
    const jobMatch = /runs\/(\d+)\/attempts\/(\d+)\/jobs/.exec(url);
    if (jobMatch) {
      const rows = jobs[jobMatch[1] + ':' + jobMatch[2]];
      return Response.json({ total_count: rows.length, jobs: rows });
    }
    const artifactRun = /runs\/(\d+)\/artifacts/.exec(url);
    assert(artifactRun);
    const runRow = runs.find((row) => row.id === Number(artifactRun[1]));
    const artifacts = evidenceNames(runRow.name, sha).map((name, index) => ({
      id: runRow.id * 100 + index,
      name:
        name +
        '-attempt-' +
        (name === 'e4-screens-chromium' ? 1 : name === 'e4-screens-firefox' ? firefoxAttempt : 1),
      digest: 'sha256:' + 'b'.repeat(64),
      size_in_bytes: 100,
      expired: false,
      expires_at: '2099-01-01T00:00:00Z',
      workflow_run: { id: runRow.id, head_sha: sha, head_branch: 'master' },
    }));
    return Response.json({ total_count: artifacts.length, artifacts });
  };
  const report = await collect(sha, 'owner/repo', 'token', send(2), true, false);
  assert.equal(report.status, 'PASS');
  const browser = report.checks.find((row) => row.name === 'CS-097b real-browser journeys');
  assert.deepEqual(
    browser.artifacts.map((row) => row.name),
    ['e4-screens-chromium-attempt-1', 'e4-screens-firefox-attempt-2'],
  );
  await assert.rejects(
    collect(sha, 'owner/repo', 'token', send(1), true, false),
    /certification artifact/,
  );
});

test('successful enclosing jobs cannot hide skipped standard or browser acceptance steps', () => {
  for (const [key, index, step] of [
    ['1:1', 0, 'Lint committed source'],
    ['1:1', 0, 'Repeat queue and synchronization fault contracts'],
    ['5:1', 0, 'Run Chromium live journeys'],
    ['5:1', 1, 'Run GeckoDriver temporary add-on journeys'],
  ]) {
    const { runs, jobs } = fixture();
    const row = jobs[key][index];
    const item = row.steps.find((entry) => entry.name === step);
    item.conclusion = 'skipped';
    assert.equal(verdict(sha, runs, jobs).status, 'FAIL');
    item.conclusion = 'success';
    row.steps.push({ ...item });
    assert.equal(verdict(sha, runs, jobs).status, 'FAIL');
  }
});

function pagedEvidence(runs, jobs, mutate = (rows) => rows) {
  return async (url) => {
    const address = new URL(url);
    const page = Number(address.searchParams.get('page') ?? 1);
    const reply = (key, rows) =>
      Response.json({
        total_count: rows.length,
        [key]: mutate(rows.slice((page - 1) * 100, page * 100), key, page),
      });
    if (address.pathname.endsWith('/actions/runs')) return reply('workflow_runs', runs);
    const match = /runs\/(\d+)\/attempts\/(\d+)\/jobs/.exec(url);
    if (match) return reply('jobs', jobs[match[1] + ':' + match[2]]);
    const artifactRun = /runs\/(\d+)\/artifacts/.exec(url);
    assert(artifactRun);
    const run = runs.find((row) => row.id === Number(artifactRun[1]));
    const artifacts = evidenceNames(run.name, sha, true).map((name, index) => ({
      id: run.id * 100 + index,
      name: name + '-attempt-1',
      digest: 'sha256:' + 'b'.repeat(64),
      size_in_bytes: 100,
      expired: false,
      expires_at: '2099-01-01T00:00:00Z',
      workflow_run: { id: run.id, head_sha: sha, head_branch: 'master' },
    }));
    return reply('artifacts', artifacts);
  };
}

test('collector follows all pages and rejects repeated identities across pages', async () => {
  const { runs, jobs } = fixture();
  const unrelated = Array.from({ length: 100 }, (_, index) => ({
    ...runs[0],
    id: 100 + index,
    name: 'unrelated',
  }));
  const all = [...unrelated, ...runs];
  const report = await collect(sha, 'owner/repo', 'token', pagedEvidence(all, jobs));
  assert.equal(report.status, 'PASS');
  const repeat = (rows, key, page) =>
    key === 'workflow_runs' && page === 2 ? [unrelated[0], ...rows.slice(1)] : rows;
  await assert.rejects(
    collect(sha, 'owner/repo', 'token', pagedEvidence(all, jobs, repeat)),
    /Incomplete workflow listing/,
  );
});

test('collector rejects artifact metadata for another run or expired evidence', async () => {
  const { runs, jobs } = fixture();
  const valid = await collect(sha, 'owner/repo', 'token', pagedEvidence(runs, jobs), true, true);
  assert.equal(valid.status, 'PASS');
  assert.equal(valid.checks.flatMap((row) => row.artifacts ?? []).length, 10);
  for (const change of [
    (row) => (row.workflow_run.id = 999),
    (row) => (row.workflow_run.head_sha = 'b'.repeat(40)),
    (row) => (row.workflow_run.head_branch = 'feature'),
    (row) => (row.expires_at = '2000-01-01T00:00:00Z'),
    (row) => delete row.workflow_run,
  ]) {
    const tamper = (rows, key) => {
      if (key === 'artifacts' && rows.length) change(rows[0]);
      return rows;
    };
    await assert.rejects(
      collect(sha, 'owner/repo', 'token', pagedEvidence(runs, jobs, tamper), true, true),
      /certification artifact/,
    );
  }
});
