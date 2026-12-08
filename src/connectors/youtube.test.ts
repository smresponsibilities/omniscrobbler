import { describe, expect, it } from 'vitest';
import { readYouTubeState, youtube } from './youtube';
import type { DocumentLike, VideoElementLike } from './generic-video';

function ytDoc(opts: {
  heading?: string;
  title?: string;
  ogTitle?: string;
  adShowing?: boolean;
  video?: Partial<VideoElementLike>;
}): DocumentLike {
  const videos: VideoElementLike[] = opts.video
    ? [
        {
          duration: 600,
          currentTime: 120,
          paused: false,
          getBoundingClientRect: () => ({ width: 1280, height: 720 }),
          ...opts.video,
        },
      ]
    : [];
  return {
    title: opts.title ?? 'Watch Video - YouTube',
    querySelector: (selector: string) => {
      if (selector === '#movie_player.ad-showing') {
        return opts.adShowing ? { getAttribute: () => null } : null;
      }
      if (selector.includes('ytd-watch-metadata') && opts.heading) {
        return { getAttribute: () => null, textContent: opts.heading };
      }
      if (selector === 'meta[property="og:title"]' && opts.ogTitle) {
        return { getAttribute: () => opts.ogTitle ?? null };
      }
      return null;
    },
    querySelectorAll: (selector: string) => (selector === 'video' ? videos : []),
  };
}

describe('youtube connector', () => {
  it('claims youtube domains', () => {
    expect(youtube.id).toBe('youtube');
    expect(youtube.matches).toContain('*://*.youtube.com/*');
  });

  it('prefers live watch heading over stale og:title on SPA navigation', () => {
    const state = readYouTubeState(
      ytDoc({
        heading: 'Current SPA Video',
        ogTitle: 'Stale Previous Video',
        video: { duration: 300, currentTime: 150, paused: false },
      }),
      'https://www.youtube.com/watch?v=abc123',
      1000,
    );
    expect(state).toMatchObject({
      connectorId: 'youtube',
      kind: 'movie',
      rawTitle: 'Current SPA Video',
      progress: 0.5,
      paused: false,
    });
  });

  it('strips trailing - YouTube from document.title fallback', () => {
    const state = readYouTubeState(
      ytDoc({
        title: 'Big Buck Bunny - YouTube',
        ogTitle: 'Stale',
        video: { duration: 300, currentTime: 60, paused: false },
      }),
      'https://www.youtube.com/watch?v=xyz',
      1000,
    );
    expect(state?.rawTitle).toBe('Big Buck Bunny');
  });

  it('represents a recognized live player without serializing Infinity as duration', () => {
    const state = readYouTubeState(
      ytDoc({ heading: 'Live broadcast', video: { duration: Infinity, currentTime: 40 } }),
      'https://www.youtube.com/live/abc',
      1000,
    );
    expect(state).toMatchObject({ live: true, position: 40, progress: 0, paused: false });
    expect(state?.duration).toBeUndefined();
  });

  it('returns null when an ad is showing or URL is not a watch page', () => {
    expect(
      readYouTubeState(
        ytDoc({ heading: 'Video', adShowing: true, video: {} }),
        'https://www.youtube.com/watch?v=abc',
        1000,
      ),
    ).toBeNull();
    expect(
      readYouTubeState(ytDoc({ heading: 'Home', video: {} }), 'https://www.youtube.com/', 1000),
    ).toBeNull();
  });
});
