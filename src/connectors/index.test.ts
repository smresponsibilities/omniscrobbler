import { describe, expect, it } from 'vitest';
import {
  connectors,
  genericReading,
  genericVideo,
  hasLongVideo,
  looksReadable,
  matchPattern,
  pickConnector,
  readVideoState,
  type DocumentLike,
  type VideoElementLike,
} from './index';
import type { Connector, MediaState } from '../types';

function videoEl(opts: Partial<VideoElementLike> = {}): VideoElementLike {
  return {
    duration: 1800,
    currentTime: 450,
    paused: false,
    getBoundingClientRect: () => ({ width: 640, height: 360 }),
    ...opts,
  };
}

function doc(opts: {
  videos?: VideoElementLike[];
  paragraphs?: number;
  images?: number;
  ogTitle?: string | null;
  title?: string;
}): DocumentLike {
  const els: VideoElementLike[] = opts.videos ?? [];
  return {
    title: opts.title ?? 'Page Title',
    querySelector: (selector: string) => {
      if (selector === 'meta[property="og:title"]') {
        return opts.ogTitle === undefined || opts.ogTitle === null
          ? null
          : { getAttribute: () => opts.ogTitle as string };
      }
      return null;
    },
    querySelectorAll: (selector: string) => {
      if (selector === 'video') return els;
      if (selector === 'p') return Array.from({ length: opts.paragraphs ?? 0 });
      if (selector === 'img') return Array.from({ length: opts.images ?? 0 });
      return [];
    },
  };
}

function siteConnector(id: string, patterns: string[]): Connector {
  return { id, kind: 'movie', matches: patterns, read: () => null };
}

describe('matchPattern', () => {
  it.each([
    ['*://example.com/*', 'https://example.com/watch/1', true],
    ['*://example.com/*', 'http://example.com/', true],
    ['*://example.com/*', 'https://evil-example.com/', false],
    ['*://example.com/*', 'https://example.com.evil.net/', false],
    ['*://*.example.com/*', 'https://sub.example.com/a', true],
    ['*://*.example.com/*', 'https://example.com/a', true],
    ['https://mangadex.org/chapter/*', 'https://mangadex.org/chapter/abc', true],
    ['https://mangadex.org/chapter/*', 'https://mangadex.org/title/xyz', false],
    ['*://example.com/path', 'https://example.com/path', true],
    ['*://example.com/path', 'https://example.com/path/more', false],
    ['not a pattern', 'https://example.com/', false],
  ])('%s vs %s -> %s', (pattern, url, expected) => {
    expect(matchPattern(pattern, url)).toBe(expected);
  });
});

describe('page-shape predicates', () => {
  it('hasLongVideo is true only for a finite video of 60 seconds or longer', () => {
    expect(hasLongVideo(doc({ videos: [videoEl({ duration: 61 })] }))).toBe(true);
    expect(hasLongVideo(doc({ videos: [videoEl({ duration: 60 })] }))).toBe(true);
    expect(hasLongVideo(doc({ videos: [videoEl({ duration: 59 })] }))).toBe(false);
    expect(hasLongVideo(doc({ videos: [videoEl({ duration: Number.POSITIVE_INFINITY })] }))).toBe(
      false,
    );
    expect(hasLongVideo(doc({ videos: [videoEl({ duration: Number.NaN })] }))).toBe(false);
    expect(hasLongVideo(doc({ videos: [] }))).toBe(false);
  });

  it('looksReadable wants several paragraphs or several images', () => {
    expect(looksReadable(doc({ paragraphs: 3 }))).toBe(true);
    expect(looksReadable(doc({ paragraphs: 2 }))).toBe(false);
    expect(looksReadable(doc({ images: 5 }))).toBe(true);
    expect(looksReadable(doc({ paragraphs: 1, images: 2 }))).toBe(false);
    expect(looksReadable(doc({}))).toBe(false);
  });
});

describe('pickConnector', () => {
  const a = siteConnector('a', ['*://a.example/*']);
  const b = siteConnector('b', ['*://b.example/*']);

  it('picks the first site connector whose pattern fits the URL', () => {
    const picked = pickConnector('https://b.example/x', doc({}), [a, b]);
    expect(picked?.id).toBe('b');
  });

  it('falls back to generic-video on a page with a long video', () => {
    const picked = pickConnector('https://plain.example/', doc({ videos: [videoEl()] }), []);
    expect(picked?.id).toBe('generic-video');
  });

  it('falls back to generic-reading on a reader-shaped page', () => {
    const picked = pickConnector('https://plain.example/', doc({ paragraphs: 4 }), []);
    expect(picked?.id).toBe('generic-reading');
  });

  it('returns null when nothing claims the page', () => {
    expect(pickConnector('https://plain.example/', doc({}), [])).toBeNull();
  });

  it('prefers a site connector over the generics', () => {
    const picked = pickConnector('https://a.example/', doc({ videos: [videoEl()] }), [a]);
    expect(picked?.id).toBe('a');
  });

  it('uses the shipped registry by default', () => {
    expect(Array.isArray(connectors)).toBe(true);
    expect(pickConnector('https://nothing-here.example/', doc({}), undefined)).toBeNull();
  });
});

describe('readVideoState', () => {
  it('reads position, duration, progress and title from the page', () => {
    const state: MediaState | null = readVideoState(
      doc({ videos: [videoEl()], ogTitle: 'My Movie', title: 'Fallback' }),
      'https://example.com/watch',
      1000,
    );
    expect(state).toMatchObject({
      connectorId: 'generic-video',
      kind: 'movie',
      url: 'https://example.com/watch',
      rawTitle: 'My Movie',
      position: 450,
      duration: 1800,
      progress: 0.25,
      paused: false,
      capturedAt: 1000,
    });
  });

  it('falls back to document.title when Open Graph metadata is absent', () => {
    const state = readVideoState(doc({ videos: [videoEl()] }), 'https://example.com/', 0);
    expect(state?.rawTitle).toBe('Page Title');
  });

  it('returns null for a short clip, a live stream, or no video at all', () => {
    expect(readVideoState(doc({ videos: [videoEl({ duration: 45 })] }), '', 0)).toBeNull();
    expect(
      readVideoState(doc({ videos: [videoEl({ duration: Number.POSITIVE_INFINITY })] }), '', 0),
    ).toBeNull();
    expect(readVideoState(doc({}), '', 0)).toBeNull();
  });

  it('chooses the largest visible video and skips zero-sized ones', () => {
    const big = videoEl({
      currentTime: 100,
      getBoundingClientRect: () => ({ width: 1280, height: 720 }),
    });
    const offscreen = videoEl({
      currentTime: 999,
      getBoundingClientRect: () => ({ width: 0, height: 0 }),
    });
    const state = readVideoState(doc({ videos: [offscreen, big] }), '', 0);
    expect(state?.position).toBe(100);
  });

  it('reports paused playback', () => {
    const state = readVideoState(doc({ videos: [videoEl({ paused: true })] }), '', 0);
    expect(state?.paused).toBe(true);
  });
});

describe('generic connectors', () => {
  it('generic-video declares itself and claims nothing statically', () => {
    expect(genericVideo.id).toBe('generic-video');
    expect(genericVideo.matches).toEqual([]);
    expect(typeof genericVideo.read).toBe('function');
  });

  it('generic-reading declares itself and claims nothing statically', () => {
    expect(genericReading.id).toBe('generic-reading');
    expect(genericReading.matches).toEqual([]);
    expect(typeof genericReading.read).toBe('function');
  });
});
