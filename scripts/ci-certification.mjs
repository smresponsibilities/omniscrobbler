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
    'Run pnpm check',
    'Run pnpm test',
    'Repeat queue and synchronization fault contracts',
    'Run pnpm test:lab',
    'Verify reviewed UI control inventory',
    'Run pnpm build',
    'Run pnpm build:firefox',
    'Lint built Firefox extension manifest',
  ],
  chromium: ['Run Chromium live journeys'],
  firefox: ['Run GeckoDriver temporary add-on journeys'],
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
        run.name === name &&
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
      if (
        row.head_sha !== sha ||
        row.run_id !== run.id ||
        row.run_attempt !== run.run_attempt ||
        row.status !== 'completed' ||
        row.conclusion !== 'success' ||
        !Array.isArray(row.steps)
      )
        return true;
      return (nativeSteps[job] ?? []).some(
        (step) =>
          row.steps?.filter(
            (item) =>
              item.name === step && item.status === 'completed' && item.conclusion === 'success',
          ).length !== 1 || row.steps.filter((item) => item.name === step).length !== 1,
      );
    });
    return missing.length
      ? { ...result, status: 'FAIL', missingOrFailedJobs: missing }
      : { ...result, status: 'PASS' };
  });
  const status = checks.some((check) => check.status === 'FAIL')
    ? 'FAIL'
    : checks.every((check) => check.status === 'PASS')
      ? 'PASS'
      : 'PENDING';
  return {
    schema: 1,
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

export function evidenceNames(name, sha, requireStress = false) {
  switch (name) {
    case 'ci':
      return requireStress ? ['stress-contract-evidence'] : [];
    case 'release audit':
      return ['release-audit-evidence'];
    case 'PR visual regression':
      return ['visual-regression-' + sha];
    case 'CS-097b real-browser journeys':
      return ['e4-screens-chromium', 'e4-screens-firefox'];
    case 'Hosted extension acceptance':
      return [
        ...['ubuntu-24.04', 'windows-2025', 'macos-15'].map(
          (os) => 'hosted-acceptance-' + os + '-' + sha,
        ),
        'hosted-firefox-ui-' + sha,
      ];
    default:
      return [];
  }
}

export function verifyEvidence(name, sha, rows, requireStress = false, attempt = 1) {
  if (!Number.isSafeInteger(attempt) || attempt < 1) throw new Error('Invalid artifact attempt');
  const names = evidenceNames(name, sha, requireStress);
  const suffix = '-attempt-' + attempt;
  // Historical first attempts predate named attempts. Release certification never falls back.
  const bound =
    requireStress ||
    attempt > 1 ||
    names.some((name) => rows.some((row) => row.name === name + suffix));
  const ids = new Set();
  return names.map((name) => {
    const artifact = bound ? name + suffix : name;
    const matches = rows.filter((row) => row.name === artifact);
    const row = matches[0];
    if (
      matches.length !== 1 ||
      row.expired !== false ||
      !Number.isSafeInteger(row.id) ||
      row.id <= 0 ||
      ids.has(row.id) ||
      !Number.isSafeInteger(row.size_in_bytes) ||
      row.size_in_bytes <= 0 ||
      !/^sha256:[a-f0-9]{64}$/.test(row.digest)
    )
      throw new Error('Missing or invalid certification artifact: ' + artifact);
    ids.add(row.id);
    return { name: artifact, id: row.id, digest: row.digest, bytes: row.size_in_bytes };
  });
}

export async function collect(
  sha,
  repository,
  token,
  send = fetch,
  requireArtifacts = false,
  requireStress = false,
) {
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
  // A rerun may have started while attempt-specific evidence was being collected.
  const latest = await get('/actions/runs?event=push&branch=master&per_page=100&head_sha=' + sha);
  if (!Array.isArray(latest.workflow_runs) || latest.total_count > latest.workflow_runs.length)
    throw new Error('Incomplete workflow listing');
  const snapshot = (rows) =>
    JSON.stringify(
      verdict(sha, rows, {}).checks.map(({ name, runId, attempt, status }) => ({
        name,
        runId,
        attempt,
        status,
      })),
    );
  if (snapshot(runs) !== snapshot(latest.workflow_runs))
    throw new Error('Workflow evidence changed during collection; collect a new snapshot');
  const report = verdict(sha, latest.workflow_runs, jobsByRun);
  if (requireArtifacts && report.status === 'PASS') {
    for (const row of report.checks) {
      if (!evidenceNames(row.name, sha, requireStress).length) continue;
      const data = await get('/actions/runs/' + row.runId + '/artifacts?per_page=100');
      if (!Array.isArray(data.artifacts) || data.total_count > data.artifacts.length)
        throw new Error('Incomplete artifact listing');
      row.artifacts = verifyEvidence(row.name, sha, data.artifacts, requireStress, row.attempt);
    }
    const final = await get('/actions/runs?event=push&branch=master&per_page=100&head_sha=' + sha);
    if (
      !Array.isArray(final.workflow_runs) ||
      final.total_count > final.workflow_runs.length ||
      snapshot(latest.workflow_runs) !== snapshot(final.workflow_runs)
    )
      throw new Error('Workflow evidence changed during artifact collection');
  }
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { GITHUB_REPOSITORY, GH_TOKEN, CERTIFICATION_SHA, GITHUB_STEP_SUMMARY } = process.env;
  const report = await collect(
    CERTIFICATION_SHA,
    GITHUB_REPOSITORY,
    GH_TOKEN,
    fetch,
    true,
    process.argv.includes('--require-stress'),
  );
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
  if (
    report.status === 'FAIL' ||
    (process.argv.includes('--require-pass') && report.status !== 'PASS')
  )
    process.exitCode = 1;
}
