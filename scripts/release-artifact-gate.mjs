import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');

export function verifyArtifacts(directory, sha, read = readFileSync) {
  if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error('Invalid expected release revision');
  const report = JSON.parse(read(join(directory, 'release-verification.json'), 'utf8'));
  if (
    report.commit !== sha ||
    report.passed !== true ||
    report.exitCode !== 0 ||
    !Array.isArray(report.issues) ||
    report.issues.length !== 0
  )
    throw new Error('Release verification report is missing, failed or stale');
  const files = [
    ['omniscrobbler-chrome.zip', report.sha256?.chrome],
    ['omniscrobbler-firefox.zip', report.sha256?.firefox],
    ['omniscrobbler-amo-source.zip', report.sha256?.source],
    ['sbom.cdx.json', report.sbomSha256],
  ];
  for (const [name, expected] of files) {
    const bytes = read(join(directory, name));
    if (!bytes.length || !/^[0-9a-f]{64}$/.test(expected) || digest(bytes) !== expected)
      throw new Error('Release artifact digest mismatch: ' + name);
  }
  if (
    report.rebuildSha256?.chrome !== report.sha256.chrome ||
    report.rebuildSha256?.firefox !== report.sha256.firefox ||
    report.rebuildSha256?.reviewerFirefox !== report.sha256.firefox ||
    report.rebuildSbomSha256 !== report.sbomSha256
  )
    throw new Error('Release rebuild evidence mismatch');
  return { sha, verified: files.map(([name]) => name) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(JSON.stringify(verifyArtifacts(process.argv[2], process.argv[3])));
}
