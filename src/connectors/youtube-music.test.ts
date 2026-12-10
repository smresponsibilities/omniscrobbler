import { describe, expect, it } from 'vitest';
import { readYouTubeMusic } from './youtube-music';
import { readYouTubeState } from './youtube';
const url = 'https://music.youtube.com/watch?v=abcdefghijk';
const metadata = { title: 'Track', artist: 'Artist' };
function fixture(ad = false, count = 1, muted = false, volume = 1): Document {
  const player = {
    duration: 100,
    currentTime: 50,
    readyState: 4,
    paused: false,
    seeking: false,
    ended: false,
    muted,
    volume,
  };
  return {
    querySelector: (selector: string) =>
      selector.startsWith('.ad-showing') ? (ad ? {} : null) : { textContent: 'Track' },
    querySelectorAll: () => Array.from({ length: count }, () => player),
  } as unknown as Document;
}
describe('YouTube Music delegated adapter', () => {
  it('captures only matching track metadata with one active finite player', () => {
    expect(readYouTubeMusic(fixture(), url, 1000, metadata)).toMatchObject({
      connectorId: 'youtube-music',
      rawTitle: 'Track',
      creator: 'Artist',
      progress: 0.5,
    });
    expect(readYouTubeMusic(fixture(), url, 1000, { ...metadata, title: 'Stale' })).toBeNull();
    expect(readYouTubeMusic(fixture(true), url, 1000, metadata)).toBeNull();
    expect(readYouTubeMusic(fixture(false, 2), url, 1000, metadata)).toBeNull();
  });
  it('marks muted or zero-volume media as paused even if the tab has other audible media', () => {
    expect(readYouTubeMusic(fixture(false, 1, true), url, 1000, metadata)?.paused).toBe(true);
    expect(readYouTubeMusic(fixture(false, 1, false, 0), url, 1000, metadata)?.paused).toBe(true);
    expect(readYouTubeMusic(fixture(), url, 1000, metadata)?.paused).toBe(false);
  });
  it('never treats the reserved music origin as an ordinary YouTube movie', () => {
    expect(readYouTubeState(fixture() as never, url, 1000)).toBeNull();
  });
});
