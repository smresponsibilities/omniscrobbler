// Fixed argument vectors: user input never becomes a shell command or arbitrary test path.
export const focusedSuites = Object.freeze({
  reader: [
    [
      'exec',
      'vitest',
      'run',
      'src/connectors/site-connectors.test.ts',
      'src/connectors/generic-reading.test.ts',
      'src/core/media-identity.test.ts',
      'src/core/session/arbitration.test.ts',
      'src/core/tracker.test.ts',
    ],
  ],
  access: [
    [
      'exec',
      'vitest',
      'run',
      'src/core/site-registration.test.ts',
      'src/core/page-access-gate.test.ts',
      'src/entrypoints/__tests__/cs-097a-host.test.ts',
    ],
  ],
  delivery: [
    [
      'exec',
      'vitest',
      'run',
      'src/core/queue.test.ts',
      'src/core/queue-reliability.test.ts',
      'src/core/music-background-runtime.test.ts',
      'src/core/music-delivery-boundary.test.ts',
      'src/core/listenbrainz-delivery.test.ts',
      'src/core/lastfm-delivery.test.ts',
    ],
  ],
  native: [['exec', 'vitest', 'run', 'src/core/native-media-import.test.ts']],
  lab: [['test:lab']],
  all: [['lint'], ['check'], ['test'], ['test:lab']],
});

export function reusableEvidence(report, sha, target, suite, commands) {
  return (
    report?.schema === 1 &&
    report.scope === 'synthetic-regression' &&
    report.status === 'PASS' &&
    report.sha === sha &&
    report.target === target &&
    report.suite === suite &&
    report.environment?.node === process.version &&
    report.environment?.pnpm === '10.6.5' &&
    report.environment?.platform === process.platform &&
    Array.isArray(report.results) &&
    report.results.length === commands.length &&
    report.results.every(
      (result, index) =>
        result.status === 'PASS' && JSON.stringify(result.args) === JSON.stringify(commands[index]),
    )
  );
}

export function renderEvidence(report) {
  return [
    '# OmniScrobbler focused regression evidence',
    '',
    '- Scope: synthetic regression only (not live acceptance)',
    '- Source: ' + report.sha,
    '- Target: ' + report.target,
    '- Suite: ' + report.suite,
    '- Result: ' + report.status,
    '- Started: ' + report.startedAt,
    '- Node: ' + report.environment.node,
    '- pnpm: ' + report.environment.pnpm,
    '- Platform: ' + report.environment.platform,
    '',
    '| Command | Result | Duration (ms) |',
    '| --- | --- | --- |',
    ...report.results.map(
      (result) =>
        '| pnpm ' +
        result.args.join(' ') +
        ' | ' +
        result.status +
        ' | ' +
        result.durationMs +
        ' |',
    ),
    '',
    'No provider or browser-native acceptance is implied by these results.',
    '',
  ].join('\n');
}
