import { describe, expect, it } from 'vitest';
import { playlistPage } from './playlist-preview';
describe('transient playlist discovery', () => {
  it('accepts only matching playlist rows and strips unnecessary data', () => {
    const row = {
      snippet: { playlistId: 'PLfixture', title: 'Lesson', description: 'private' },
      contentDetails: { videoId: 'abcdefghijk' },
    };
    expect(
      playlistPage(
        {
          items: [row, { ...row, snippet: { ...row.snippet, playlistId: 'other' } }],
          nextPageToken: 'next',
        },
        'PLfixture',
      ),
    ).toEqual({ videos: [{ id: 'abcdefghijk', title: 'Lesson' }], next: 'next' });
  });
  it('rejects oversized pages and malformed pagination', () => {
    expect(() => playlistPage({ items: Array(51).fill({}) }, 'PLfixture')).toThrow();
    expect(() => playlistPage({ items: [], nextPageToken: 42 }, 'PLfixture')).toThrow();
  });
});
