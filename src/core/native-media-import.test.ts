import { describe, expect, it } from 'vitest';
import { mergeNativeMedia, parseNativeMedia } from './native-media-import';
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
