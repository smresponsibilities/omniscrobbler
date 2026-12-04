import type { ArchiveManifest, ArchivePart } from './hardening-contract';

export const PART_BYTES = 8 * 1024 * 1024;
export const PART_EVENTS = 1000;

export async function digest(bytes: ArrayBuffer): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function archiveChain(parts: readonly ArchivePart[]): Promise<string> {
  let previous = '0'.repeat(64);
  for (const part of parts) {
    const bytes = new TextEncoder().encode(
      JSON.stringify([
        previous,
        part.index,
        part.filename,
        part.bytes,
        part.occurrenceCount,
        part.sha256,
      ]),
    );
    previous = await digest(bytes.buffer);
  }
  return previous;
}

export async function makeArchiveManifest(
  parts: readonly ArchivePart[],
  occurrenceCount: number,
): Promise<ArchiveManifest> {
  return {
    schemaVersion: 2,
    format: 'portable-backup-v2-chain',
    occurrenceCount,
    parts,
    chainSha256: await archiveChain(parts),
  };
}

export async function validateManifest(manifest: ArchiveManifest): Promise<void> {
  if (
    !manifest ||
    manifest.schemaVersion !== 2 ||
    manifest.format !== 'portable-backup-v2-chain' ||
    !Array.isArray(manifest.parts) ||
    !manifest.parts.length ||
    !Number.isSafeInteger(manifest.occurrenceCount) ||
    manifest.occurrenceCount < 0
  )
    throw new Error('Invalid multipart manifest');
  const names = new Set<string>();
  let count = 0;
  for (const [index, part] of manifest.parts.entries()) {
    if (
      !part ||
      part.index !== index + 1 ||
      typeof part.filename !== 'string' ||
      !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}\.json$/.test(part.filename) ||
      names.has(part.filename) ||
      !Number.isSafeInteger(part.bytes) ||
      part.bytes < 1 ||
      part.bytes > PART_BYTES ||
      !Number.isSafeInteger(part.occurrenceCount) ||
      part.occurrenceCount < 0 ||
      part.occurrenceCount > PART_EVENTS ||
      (part.occurrenceCount === 0 && manifest.parts.length !== 1) ||
      typeof part.sha256 !== 'string' ||
      !/^[a-f0-9]{64}$/.test(part.sha256)
    )
      throw new Error('Invalid multipart descriptor');
    names.add(part.filename);
    count += part.occurrenceCount;
  }
  if (
    count !== manifest.occurrenceCount ||
    (await archiveChain(manifest.parts)) !== manifest.chainSha256
  )
    throw new Error('Multipart manifest chain or count mismatch');
}
