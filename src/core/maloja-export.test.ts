import { describe, expect, it, vi } from 'vitest';
import { malojaMusicFile } from './maloja-export';
import type { ObservedListen } from './music-observation';

const date = Date.UTC(2026, 11, 28, 20, 21, 22, 987);
const first: ObservedListen = {
  id: 'private-occurrence',
  videoId: 'private-yt-id',
  title: 'Local “fixture” — रात',
  artist: 'Artist one, Artist two',
  listenedAt: date - 800,
  observedSeconds: 62.75,
  duration: 121.5,
};

describe('local Maloja 3.2.12 music export', () => {
  it('exports reviewed text, distinct occurrences, seconds and no private routing fields', () => {
    const forbidden = vi.fn(() => {
      throw new Error('The file must not send network requests');
    });
    vi.stubGlobal('fetch', forbidden);
    try {
      const dup = { ...first, id: 'another-id', listenedAt: first.listenedAt + 50 };
      const extra = { ...first, url: 'https://example.test/?private=read', credential: 'private' };
      const file = malojaMusicFile([extra, dup], date);
      expect(file.filename).toBe('maloja_export_2026_12_28_20_21_22_987.json');
      expect(file.filename).toMatch(/^maloja_export[_0-9]*\.json$/);
      const track = { title: first.title, artists: [first.artist], length: 121 };
      const row = { time: Math.floor(first.listenedAt / 1000), duration: 62, track };
      expect(JSON.parse(file.content)).toEqual({
        maloja: { export_time: Math.floor(date / 1000) },
        scrobbles: [row, row],
      });
      expect(file.content).not.toMatch(/private|example\.test/);
      expect(forbidden).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('rejects malformed, partial, empty or oversized exports without hidden skipping', () => {
    expect(() => malojaMusicFile([], date)).toThrow();
    for (const patch of [
      { title: '' },
      { artist: ' ' },
      { title: 'null\0byte' },
      { listenedAt: Infinity },
      { listenedAt: -1 },
      { observedSeconds: 4 },
      { observedSeconds: 500 },
      { duration: 0 },
    ])
      expect(() => malojaMusicFile([first, { ...first, ...patch }], date)).toThrow();
    expect(() => malojaMusicFile([first], -1)).toThrow();
    expect(() => malojaMusicFile(Array(5001).fill(first), date)).toThrow();
    const verbose = { ...first, title: '書'.repeat(450), artist: '歌'.repeat(450) };
    expect(() => malojaMusicFile(Array(850).fill(verbose), date)).toThrow(/too large/);
  });
});
