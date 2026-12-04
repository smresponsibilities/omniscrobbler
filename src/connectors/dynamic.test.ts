import { describe, it, expect, vi } from 'vitest';
import {
  dynamic,
  extractMetadata,
  matchesDynamicDomain,
  readDynamicPage,
  readDynamicState,
} from './dynamic';
import type { DocumentLike, VideoElementLike } from './generic-video';

/** A page with an optional visible, long-running player. */
function page(opts: { video?: boolean; ogTitle?: string } = {}): DocumentLike {
  const videos: VideoElementLike[] = opts.video
    ? [
        {
          duration: 1800,
          currentTime: 450,
          paused: false,
          getBoundingClientRect: () => ({ width: 1280, height: 720 }),
        },
      ]
    : [];
  return {
    title: 'Blade Runner 2049',
    querySelector: (selector: string) =>
      selector === 'meta[property="og:title"]' && opts.ogTitle
        ? { getAttribute: () => opts.ogTitle as string }
        : null,
    querySelectorAll: (selector: string) => (selector === 'video' ? videos : []),
  };
}

// A domain the connector actually claims; the domain list is data, not a wildcard.
const MOVIE_PAGE = 'https://www.netflix.com/watch/123';

describe('matchesDynamicDomain', () => {
  it('matches a curated streaming domain', () => {
    expect(matchesDynamicDomain('https://www.netflix.com/watch/123')).toBe(true);
    expect(matchesDynamicDomain('https://fmovies.to/film/1')).toBe(true);
  });

  it('does not match an unrelated origin', () => {
    expect(matchesDynamicDomain('https://example.com/watch/1')).toBe(false);
    expect(matchesDynamicDomain('not a url')).toBe(false);
  });
});

describe('extractMetadata', () => {
  it('prefers JSON-LD over Open Graph', () => {
    const html =
      '<html><head><meta property="og:title" content="Test Title"><script type="application/ld+json">{ "name": "JSON-LD Title", "@type": "Movie" }</script></head></html>';
    const metadata = extractMetadata(html);
    expect(metadata).not.toBeNull();
    expect(metadata?.title).toBe('JSON-LD Title');
  });

  it('falls back to Open Graph, then to the title tag', () => {
    expect(extractMetadata('<meta property="og:title" content="OG Title">')?.title).toBe(
      'OG Title',
    );
    expect(extractMetadata('<title>Tag Title</title>')?.title).toBe('Tag Title');
  });

  it('returns null when the page says nothing', () => {
    expect(extractMetadata('<html><body>hi</body></html>')).toBeNull();
  });
});

describe('dynamic connector', () => {
  it('declares itself with id "dynamic", kind "movie", and a non-empty domain list', () => {
    expect(dynamic.id).toBe('dynamic');
    expect(dynamic.kind).toBe('movie');
    expect(dynamic.matches.length).toBeGreaterThan(0);
    expect(typeof dynamic.read).toBe('function');
  });

  it('reads synchronously, as the Connector contract requires', () => {
    // A promise here would be silently dropped by the content-script heartbeat loop.
    expect(dynamic.read()).not.toBeInstanceOf(Promise);
  });

  it('claims each domain once', () => {
    expect(new Set(dynamic.matches).size).toBe(dynamic.matches.length);
  });
});

describe('readDynamicPage', () => {
  it('reports real playback, because registering this connector retires the generic fallback', () => {
    const state = readDynamicPage(page({ video: true }), MOVIE_PAGE, '', 1000);

    expect(state).toMatchObject({
      connectorId: 'dynamic',
      rawTitle: 'Blade Runner 2049',
      position: 450,
      duration: 1800,
      progress: 0.25,
      paused: false,
    });
    // progress 0 here would mean the tracker never opens a session on any claimed domain.
    expect(state?.progress).toBeGreaterThan(0);
  });

  it('falls back to identity-only metadata when the page has no player', () => {
    const state = readDynamicPage(
      page(),
      MOVIE_PAGE,
      '<meta property="og:title" content="Blade Runner 2049">',
      1000,
    );

    expect(state).toMatchObject({ connectorId: 'dynamic', progress: 0, capturedAt: 1000 });
  });

  it('returns null on a domain the connector does not claim, even with a player', () => {
    expect(readDynamicPage(page({ video: true }), 'https://example.com/watch/1', '', 0)).toBeNull();
  });
});

describe('readDynamicState', () => {
  it('returns null on a domain this connector does not claim', () => {
    expect(
      readDynamicState({ url: 'https://example.com/watch/1', html: '<title>X</title>' }),
    ).toBeNull();
  });

  it('returns null instead of guessing a title the page did not provide', () => {
    expect(readDynamicState({ url: MOVIE_PAGE, html: '<html></html>' })).toBeNull();
  });

  it('reads a movie title and its year from Open Graph', () => {
    const state = readDynamicState({
      url: MOVIE_PAGE,
      html: '<meta property="og:title" content="Blade Runner 2049">',
      now: 1000,
    });
    expect(state).toEqual({
      connectorId: 'dynamic',
      kind: 'movie',
      url: MOVIE_PAGE,
      rawTitle: 'Blade Runner 2049',
      progress: 0,
      paused: false,
      capturedAt: 1000,
    });
  });

  it('reads a JSON-LD episode as a show', () => {
    const state = readDynamicState({
      url: MOVIE_PAGE,
      html: '<script type="application/ld+json">{"@type":"TVEpisode","name":"Pilot"}</script>',
    });
    expect(state?.kind).toBe('show');
    expect(state?.rawTitle).toBe('Pilot');
  });

  it('trims surrounding whitespace out of the title', () => {
    const state = readDynamicState({
      url: MOVIE_PAGE,
      html: '<meta property="og:title" content="  Spaced Out  ">',
    });
    expect(state?.rawTitle).toBe('Spaced Out');
  });
});

describe('DEF-024 dynamic reader privacy', () => {
  it('does not match a domain named only in URL credentials', () => {
    expect(matchesDynamicDomain('https://other.test@www.netflix.com/watch/123')).toBe(false);
  });

  it('reads the player without serializing the entire document', () => {
    const readOuterHTML = vi.fn(() => '<html><title>Fixture</title></html>');
    vi.stubGlobal('window', { location: { href: MOVIE_PAGE } });
    vi.stubGlobal('document', {
      ...page({ video: true }),
      documentElement: {
        get outerHTML() {
          return readOuterHTML();
        },
      },
    });
    try {
      expect(dynamic.read()?.progress).toBe(0.25);
      expect(readOuterHTML).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('DEF-025 malformed dynamic metadata', () => {
  it('skips non-string JSON-LD titles without throwing and uses valid fallback metadata', () => {
    const html =
      '<script type="application/ld+json">{"@type":"Movie","name":{"bad":true}}</script>' +
      '<meta property="og:title" content="Actual title">';
    expect(() => readDynamicState({ url: MOVIE_PAGE, html })).not.toThrow();
    expect(readDynamicState({ url: MOVIE_PAGE, html })?.rawTitle).toBe('Actual title');
  });
});
