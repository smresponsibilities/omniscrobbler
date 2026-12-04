import { canonicalZip, safePath } from './archive.ts';
import type { SourceBundle, SourceEntry } from './release-contract';

export function packSource(
  entries: readonly SourceEntry[],
  commit: string,
  firefoxSha256: string,
): SourceBundle {
  if (!/^[a-f0-9]{40}$/.test(commit) || !/^[a-f0-9]{64}$/.test(firefoxSha256))
    throw new Error('Invalid source provenance');
  const tracked = entries.filter((entry) => entry.tracked);
  for (const entry of tracked) {
    if (
      !safePath(entry.path) ||
      entry.path.split('/').some((part) => {
        const name = part.toLowerCase();
        return (
          ['.git', 'node_modules', '.output', '.wxt', '.cache', 'coverage', '_ref'].includes(
            name,
          ) || name.startsWith('.env')
        );
      }) ||
      /\.(?:pem|key|p12|pfx|zip|tgz|log)$/i.test(entry.path)
    )
      throw new Error('Forbidden tracked source file: ' + entry.path);
    if (/\.(?:[cm]?js|tsx?|json|ya?ml|md|txt|svelte)$/i.test(entry.path)) {
      const text = new TextDecoder('utf-8', { fatal: true }).decode(entry.bytes);
      if (/-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----|gh[pousr]_[a-z0-9]{30,}/i.test(text))
        throw new Error('Potential secret in source file: ' + entry.path);
    }
  }
  for (const path of ['package.json', 'pnpm-lock.yaml', 'wxt.config.ts', 'LICENSE']) {
    if (!tracked.some((entry) => entry.path === path))
      throw new Error('Missing source file: ' + path);
  }
  const reviewerInstructions = [
    '# AMO source rebuild',
    '',
    'Source commit: ' + commit,
    'Toolchain: Linux x64, Node ' + process.version + ', pnpm@10.6.5; UTC.',
    'Run in a fresh extracted directory with no local configuration:',
    'pnpm install --frozen-lockfile',
    'pnpm build:firefox',
    'node scripts/release-verify.mjs --pack firefox .output/firefox-mv3 firefox.zip',
    'Expected unsigned Firefox ZIP SHA-256: ' + firefoxSha256,
    'Compare with sha256sum firefox.zip. Mozilla signing is outside this comparison.',
    '',
  ].join('\n');
  return {
    archive: canonicalZip([
      ...tracked,
      {
        path: 'AMO_REVIEWER_BUILD.md',
        bytes: new TextEncoder().encode(reviewerInstructions),
        mode: 0o100644,
        modifiedAt: 0,
      },
    ]),
    reviewerInstructions,
  };
}
