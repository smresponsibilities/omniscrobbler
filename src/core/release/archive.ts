import type { ReleaseEntry, StoreTarget } from './release-contract';

const ZIP_LIMIT = 0xffffffff;
const UTF8 = 0x0800;
const DOS_DATE = 0x21;

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function safePath(path: string): boolean {
  return (
    path.length > 0 &&
    !/[\\:]/.test(path) &&
    Array.from(path).every((char) => {
      const code = char.charCodeAt(0);
      return code >= 32 && code !== 127;
    }) &&
    path.normalize('NFC') === path &&
    path.split('/').every((part) => part !== '' && part !== '.' && part !== '..') &&
    !path.split('/').some((part) => /[. ]$/.test(part))
  );
}

export function forbiddenExtensionPath(path: string): boolean {
  return (
    !safePath(path) ||
    path.split('/').some((part) => {
      const lower = part.toLowerCase();
      return (
        lower.startsWith('.') ||
        ['src', 'test', 'tests', 'fixtures', 'node_modules', 'coverage', 'cache'].includes(lower)
      );
    }) ||
    /(?:\.map|\.ts|\.tsx|\.svelte|\.pem|\.key|\.p12|\.zip|\.tgz|\.log)$/i.test(path) ||
    /(?:^|[./_-])(?:test|spec|fixture|development|secrets?|credentials)(?:[./_-]|$)/i.test(path)
  );
}

/** Canonical ZIP32, stored (no compression), no extra fields or platform-dependent metadata. */
export function canonicalZip(entries: readonly ReleaseEntry[]): Uint8Array {
  if (entries.length === 0 || entries.length > 0xffff) throw new Error('Invalid ZIP file count');
  const seen = new Set<string>();
  const ordered = entries.map((entry) => {
    const name = Buffer.from(entry.path, 'utf8');
    const identity = entry.path.toLowerCase();
    if (!safePath(entry.path) || name.toString('utf8') !== entry.path || name.length > 0xffff)
      throw new Error('Unsafe archive path');
    if (seen.has(identity)) throw new Error('Duplicate archive path');
    seen.add(identity);
    if ((entry.mode & 0o170000) !== 0o100000) throw new Error('Non-regular archive file');
    if (entry.bytes.length >= ZIP_LIMIT) throw new Error('Archive file exceeds ZIP32 limit');
    return { entry, name };
  });
  ordered.sort((a, b) => Buffer.compare(a.name, b.name));
  const local: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  let directorySize = 0;
  for (const { entry, name } of ordered) {
    const size = entry.bytes.length;
    const checksum = crc32(entry.bytes);
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(UTF8, 6);
    header.writeUInt16LE(DOS_DATE, 12);
    header.writeUInt32LE(checksum, 14);
    header.writeUInt32LE(size, 18);
    header.writeUInt32LE(size, 22);
    header.writeUInt16LE(name.length, 26);
    const record = Buffer.alloc(46);
    record.writeUInt32LE(0x02014b50, 0);
    record.writeUInt16LE(0x0314, 4);
    record.writeUInt16LE(20, 6);
    record.writeUInt16LE(UTF8, 8);
    record.writeUInt16LE(DOS_DATE, 14);
    record.writeUInt32LE(checksum, 16);
    record.writeUInt32LE(size, 20);
    record.writeUInt32LE(size, 24);
    record.writeUInt16LE(name.length, 28);
    record.writeUInt32LE((0o100644 << 16) >>> 0, 38);
    record.writeUInt32LE(offset, 42);
    local.push(header, name, Buffer.from(entry.bytes));
    central.push(record, name);
    offset += header.length + name.length + size;
    directorySize += record.length + name.length;
    if (offset + directorySize + 22 >= ZIP_LIMIT) throw new Error('Archive exceeds ZIP32 limit');
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(ordered.length, 8);
  end.writeUInt16LE(ordered.length, 10);
  end.writeUInt32LE(directorySize, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, ...central, end]);
}

export function packExtension(target: StoreTarget, entries: readonly ReleaseEntry[]): Uint8Array {
  if (target !== 'chrome' && target !== 'firefox') throw new Error('Unknown store target');
  if (!entries.some((entry) => entry.path === 'manifest.json'))
    throw new Error('Missing manifest file');
  for (const entry of entries) {
    if (forbiddenExtensionPath(entry.path)) throw new Error('Forbidden extension file path');
  }
  return canonicalZip(entries);
}
