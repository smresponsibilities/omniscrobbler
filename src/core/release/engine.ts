export { packExtension } from './archive.ts';
export { auditManifest } from './manifest.ts';
export { auditBundle } from './bundle.ts';

export function packSource(): never {
  throw new Error('CS-103 Slice 2 unimplemented: AMO reviewer bundle');
}

export function auditPrivacy(): never {
  throw new Error('CS-103 Slice 2 unimplemented: disclosure audit');
}

export function verifyRelease(): never {
  throw new Error('CS-103 Slice 2 unimplemented: release verification');
}
