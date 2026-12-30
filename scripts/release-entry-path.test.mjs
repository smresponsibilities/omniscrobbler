import assert from 'node:assert/strict';
import { posix, win32 } from 'node:path';
import test from 'node:test';
import { forbiddenExtensionPath, packExtension } from '../src/core/release/archive.ts';
import { releaseEntryPath } from './release-entry-path.mjs';

const entry = (path, bytes = new Uint8Array([1, 2, 3])) => ({
  path,
  bytes,
  mode: 0o100644,
  modifiedAt: 0,
});
const pack = (name) =>
  packExtension('chrome', [
    entry('manifest.json', new TextEncoder().encode('{"manifest_version":3}')),
    entry(name),
  ]);

test('the Windows failure reproduces before normalization; canonical ZIPs then match POSIX', () => {
  const base = String.raw`D:\work\chrome-mv3`;
  const file = String.raw`D:\work\chrome-mv3\chunks\bundle.js`;
  const native = win32.relative(base, file);
  assert.equal(native, String.raw`chunks\bundle.js`);
  assert.throws(() => pack(native), /Forbidden extension file path/);
  const Windows = releaseEntryPath(base, file, win32);
  const Linux = releaseEntryPath('/work/chrome-mv3', '/work/chrome-mv3/chunks/bundle.js', posix);
  assert.equal(Windows, 'chunks/bundle.js');
  assert.equal(Linux, Windows);
  assert.deepEqual(pack(Windows), pack(Linux));
});

test('POSIX backslash names stay literal and the ZIP guard still refuses every unsafe name', () => {
  const literal = String.raw`assets\badge.svg`;
  const fromDisk = releaseEntryPath('/tmp/pkg', '/tmp/pkg/' + literal, posix);
  assert.equal(fromDisk, literal);
  const escaping = releaseEntryPath('C:\\pkg', 'C:\\outside.js', win32);
  const otherDrive = releaseEntryPath('C:\\pkg', 'D:\\outside.js', win32);
  for (const name of [
    fromDisk,
    escaping,
    otherDrive,
    '/absolute.js',
    'assets/.env',
    'assets/file.pem',
    'tests/fixture.js',
  ]) {
    assert.equal(forbiddenExtensionPath(name), true, name);
    assert.throws(() => pack(name), /Forbidden extension file path/);
  }
});
