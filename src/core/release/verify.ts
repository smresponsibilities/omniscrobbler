import { createHash } from 'node:crypto';
import type { ReleaseIssue, ReleaseReport, VerificationInput } from './release-contract';

export function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

export function verifyRelease(input: VerificationInput): ReleaseReport {
  const issues: ReleaseIssue[] = [];
  const reviewerNotes: string[] = [];
  for (const key of ['manifest', 'bundle', 'privacy', 'source'] as const) {
    const check = input.checks[key];
    if (!check) issues.push({ code: 'missing-check', path: key });
    else {
      issues.push(...check.issues);
      reviewerNotes.push(...check.reviewerNotes);
    }
  }
  for (const target of ['chrome', 'firefox'] as const) {
    const [first, second] = input.builds[target];
    if (!first.length || !Buffer.from(first).equals(second))
      issues.push({ code: 'reproducibility', path: target });
  }
  if (!Buffer.from(input.builds.firefox[0]).equals(input.reviewerFirefox))
    issues.push({ code: 'reviewer-parity', path: 'firefox' });
  if (!input.source.length || !/^[a-f0-9]{40}$/.test(input.commit))
    issues.push({ code: 'missing-check', path: 'source-provenance' });
  return {
    commit: input.commit,
    passed: issues.length === 0,
    exitCode: issues.length === 0 ? 0 : 1,
    sha256: {
      chrome: sha256(input.builds.chrome[0]),
      firefox: sha256(input.builds.firefox[0]),
      source: sha256(input.source),
    },
    issues,
    reviewerNotes,
  };
}
