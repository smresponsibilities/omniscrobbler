import { describe, expect, it } from 'vitest';
import { validPlaylistCache } from './playlist-cache';
const value = {
  id: 'PLabcdefghijk',
  fetchedAt: 1000,
  videos: [{ id: 'abcdefghijk', title: 'Lesson' }],
  truncated: false,
};
describe('bounded playlist cache', () => {
  it('expires within 24h, rejects clock rollback and strips extra fields', () => {
    expect(validPlaylistCache({ ...value, key: 'secret' }, 1000)).toEqual(value);
    expect(validPlaylistCache(value, 1000 + 24 * 3600000)).toBeUndefined();
    expect(validPlaylistCache(value, 999)).toBeUndefined();
  });
  it('rejects duplicate, malformed and over-limit records', () => {
    expect(
      validPlaylistCache({ ...value, videos: [...value.videos, ...value.videos] }, 1000),
    ).toBeUndefined();
    expect(
      validPlaylistCache({ ...value, videos: [{ id: 'bad', title: 'Lesson' }] }, 1000),
    ).toBeUndefined();
    expect(
      validPlaylistCache({ ...value, videos: Array(251).fill(value.videos[0]) }, 1000),
    ).toBeUndefined();
  });
});
