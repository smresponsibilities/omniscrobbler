import { appendFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const required = [
  ['ci', 'ci.yml', ['check']],
  ['release audit', 'release-audit.yml', ['verify']],
  ['Trakt Accounts interaction probe', 'trakt-device-probe.yml', ['accounts']],
  ['PR visual regression', 'ui-visual-regression.yml', ['visual']],
  ['CS-097b real-browser journeys', 'cs-097b-browser.yml', ['chromium', 'firefox']],
  [
    'Hosted extension acceptance',
    'hosted-acceptance.yml',
    [
      'Production extension / ubuntu-24.04',
      'Production extension / windows-2025',
      'Production extension / macos-15',
      'Production Firefox UI / Ubuntu',
    ],
  ],
];

const nativeSteps = {
  check: [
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
  ],
  chromium: ['Run Chromium live journeys'],
  'Production extension / ubuntu-24.04': [
    'All options screens and popup UI acceptance',
    'Real Linux media capture and Journal import',
    'Run isolated installed-extension reader journey (Linux grant setup)',
  ],
  'Production extension / windows-2025': [
    'All options screens and popup UI acceptance',
    'Real Windows GSMTC fixture and Journal import',
  ],
  'Production extension / macos-15': [
    'All options screens and popup UI acceptance',
    'macOS Music recorder contract tests',
  ],
  'Production Firefox UI / Ubuntu': ['Audit installed production Firefox screens'],
};

export function verdict(sha, runs, jobsByRun) {
  if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error('Invalid certification SHA');
  const checks = required.map(([name, file, jobs]) => {
    const matches = runs.filter(
      (run) =>
        run.head_sha === sha &&
        run.head_branch === 'master' &&
        run.event === 'push' &&
        run.path?.split('@')[0] === '.github/workflows/' + file,
    );
    const run = matches.sort((a, b) => b.id - a.id || b.run_attempt - a.run_attempt)[0];
    if (!run) return { name, status: 'MISSING' };
    const result = { name, runId: run.id, attempt: run.run_attempt, status: 'PENDING' };
    if (run.status !== 'completed') return result;
    if (run.conclusion !== 'success') return { ...result, status: 'FAIL' };
    const actual = jobsByRun[run.id + ':' + run.run_attempt];
    if (!Array.isArray(actual)) return { ...result, status: 'INCOMPLETE' };
    const missing = jobs.filter((job) => {
      const rows = actual.filter((row) => row.name === job);
      if (rows.length !== 1) return true;
      const row = rows[0];
      if (row.head_sha !== sha || row.status !== 'completed' || row.conclusion !== 'success')
        return true;
      return (nativeSteps[job] ?? []).some(
        (step) =>
          (row.steps ?? []).filter((item) => item.name === step).length !== 1 ||
          !row.steps?.some(
            (item) =>
              item.name === step && item.status === 'completed' && item.conclusion === 'success',
          ),
      );
    });
    const evidence = jobs.map((name) => ({
      name,
      rows: actual
        .filter((row) => row.name === name)
        .map((row) => ({
          id: row.id,
          status: row.status,
          conclusion: row.conclusion,
          criticalSteps: (nativeSteps[name] ?? []).map((step) => ({
            name: step,
            matches: (row.steps ?? [])
              .filter((item) => item.name === step)
              .map((item) => ({ status: item.status, conclusion: item.conclusion })),
          })),
        })),
    }));
    return missing.length
      ? { ...result, status: 'FAIL', missingOrFailedJobs: missing, jobs: evidence }
      : { ...result, status: 'PASS', jobs: evidence };
  });
  const status = checks.some((check) => check.status === 'FAIL')
    ? 'FAIL'
    : checks.every((check) => check.status === 'PASS')
      ? 'PASS'
      : 'PENDING';
  return {
    schema: 2,
    sha,
    scope: 'automated master push certification only',
    status,
    checks,
    exclusions: [
      'Live provider credentials and real mutations',
      'Physical playback and native permission approval',
      'Complete individual UI-control behavior',
      'Store submission and reviewer approval',
    ],
  };
}

export async function collect(sha, repository, token, send = fetch) {
  if (!/^[0-9a-f]{40}$/.test(sha) || !/^[\w.-]+\/[\w.-]+$/.test(repository) || !token)
    throw new Error('Invalid certification input');
  async function get(path) {
    const response = await send('https://api.github.com/repos/' + repository + path, {
      headers: {
        Authorization: 'Bearer ' + token,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
      },
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw new Error('GitHub evidence request failed: ' + response.status);
    return response.json();
  }
  const data = await get('/actions/runs?event=push&branch=master&per_page=100&head_sha=' + sha);
  if (!Array.isArray(data.workflow_runs) || data.total_count > data.workflow_runs.length)
    throw new Error('Incomplete workflow listing');
  const runs = data.workflow_runs;
  const initial = verdict(sha, runs, {});
  const jobsByRun = {};
  for (const check of initial.checks.filter((row) => row.status === 'INCOMPLETE')) {
    if (!Number.isSafeInteger(check.runId) || !Number.isSafeInteger(check.attempt))
      throw new Error('Invalid workflow attempt identity');
    const key = check.runId + ':' + check.attempt;
    const data = await get(
      '/actions/runs/' + check.runId + '/attempts/' + check.attempt + '/jobs?per_page=100',
    );
    if (!Array.isArray(data.jobs) || data.total_count > data.jobs.length)
      throw new Error('Incomplete job listing');
    jobsByRun[key] = data.jobs;
  }
  return verdict(sha, runs, jobsByRun);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { GITHUB_REPOSITORY, GH_TOKEN, CERTIFICATION_SHA, GITHUB_STEP_SUMMARY } = process.env;
  const report = await collect(CERTIFICATION_SHA, GITHUB_REPOSITORY, GH_TOKEN);
  writeFileSync('certification.json', JSON.stringify(report, null, 2) + '\n');
  const summary = [
    '# Automated master certification: ' + report.status,
    '',
    'Exact commit: `' + report.sha + '`',
    '',
    '| Required workflow | Verdict | Run |',
    '| --- | --- | --- |',
    ...report.checks.map(
      (row) =>
        '| ' +
        row.name +
        ' | ' +
        row.status +
        ' | ' +
        (row.runId ? String(row.runId) + ' (attempt ' + row.attempt + ')' : 'not observed') +
        ' |',
    ),
    '',
    'Excluded from automated certification: ' + report.exclusions.join('; ') + '.',
    '',
    'PENDING means not certified. A successful report-generation job is not itself certification.',
  ].join('\n');
  console.log(summary);
  if (GITHUB_STEP_SUMMARY) appendFileSync(GITHUB_STEP_SUMMARY, summary + '\n');
  if (report.status === 'FAIL') process.exitCode = 1;
}
