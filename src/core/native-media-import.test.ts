import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  NativeMediaReviewChanged,
  clearNativeMedia,
  importNativeMedia,
  listNativeMedia,
  mergeNativeMedia,
  parseNativeMedia,
} from './native-media-import';

const store = vi.hoisted(() => new Map<string, unknown>());
vi.mock('wxt/browser', async () => ({
  browser: { storage: (await import('../test/fake-storage')).fakeStorage(store) },
}));
beforeEach(() => store.clear());
const row = {
  version: 1,
  source: 'gsmtc',
  app: 'Spotify.exe',
  title: 'Track',
  artist: 'Artist',
  position: 10,
  duration: 100,
  playing: true,
  at: 1700000000000,
};
describe('isolated native media observations', () => {
  it('keeps only the allowlisted evidence and deduplicates imports', () => {
    const result = parseNativeMedia(JSON.stringify({ ...row, path: 'private', url: 'private' }));
    expect(result).toHaveLength(1);
    expect(result[0]).not.toHaveProperty('path');
    expect(result[0]).not.toHaveProperty('url');
    expect(result[0]).not.toHaveProperty('completed');
    expect(mergeNativeMedia(result, result).added).toBe(0);
  });
  it('accepts only the exact macOS Music source and strips private fields', () => {
    const music = { ...row, source: 'music-applescript', app: 'com.apple.Music' };
    expect(parseNativeMedia(JSON.stringify({ ...music, persistentId: 'private' }))).toEqual([
      expect.not.objectContaining({ persistentId: 'private' }),
    ]);
    expect(() => parseNativeMedia(JSON.stringify({ ...music, app: 'Other.app' }))).toThrow();
  });

  it('rejects empty recordings instead of silently producing an empty preview', () => {
    expect(() => parseNativeMedia('')).toThrow('No native observations in file.');
    expect(() => parseNativeMedia('\uFEFF\r\n  \n')).toThrow('No native observations in file.');
  });

  it('rejects browser sources, inconsistent timestamps and invalid position', () => {
    expect(() => parseNativeMedia(JSON.stringify({ ...row, app: 'Firefox' }))).toThrow();
    expect(() =>
      parseNativeMedia(JSON.stringify(row) + '\n' + JSON.stringify({ ...row, title: 'Different' })),
    ).toThrow();
    expect(() => parseNativeMedia(JSON.stringify({ ...row, position: 101 }))).toThrow();
  });
});

describe('native observation review transactions', () => {
  const first = parseNativeMedia(JSON.stringify(row));
  const next = parseNativeMedia(JSON.stringify({ ...row, at: row.at + 1, position: 24 }));

  it('rejects a confirmation that predates an import and allows a fresh clear', async () => {
    expect(await importNativeMedia(first, [])).toBe(1);
    const reviewed = await listNativeMedia();
    expect(await importNativeMedia(next, reviewed)).toBe(1);
    await expect(clearNativeMedia(reviewed)).rejects.toThrow(NativeMediaReviewChanged);
    const current = await listNativeMedia();
    expect(current).toEqual([...next, ...first]);
    await clearNativeMedia(current);
    expect(await listNativeMedia()).toEqual([]);
  });

  it('does not resurrect records after a different tab clears the preview baseline', async () => {
    await importNativeMedia(first, []);
    const reviewed = await listNativeMedia();
    const candidate = [...next, ...first];
    await clearNativeMedia(reviewed);
    await expect(importNativeMedia(candidate, reviewed)).rejects.toThrow(NativeMediaReviewChanged);
    expect(await listNativeMedia()).toEqual([]);
    expect(await importNativeMedia(candidate, [])).toBe(2);
  });

  it('requires exact values rather than a count match, but ignores presentation order', async () => {
    await importNativeMedia(first, []);
    await clearNativeMedia(first);
    await importNativeMedia(next, []);
    await expect(clearNativeMedia(first)).rejects.toThrow(NativeMediaReviewChanged);
    expect(await importNativeMedia(first, next)).toBe(1);
    expect(await importNativeMedia(next, [...first, ...next])).toBe(0);
    await clearNativeMedia([...first, ...next]);
    expect(await listNativeMedia()).toEqual([]);
  });
});
