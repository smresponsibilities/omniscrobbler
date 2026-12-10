import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { browser } from 'wxt/browser';

vi.mock('wxt/browser', async () => ({
  browser: { storage: (await import('../test/fake-storage')).fakeStorage() },
}));
import {
  connectors,
  documentTemplateIds,
  genericReading,
  genericVideo,
  themeTemplateIds,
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
    ['http://127.0.0.1/*', 'http://127.0.0.1:8123/movie.html', true],
    ['*://localhost/*', 'http://localhost:5173/read/1', true],
    ['not a pattern', 'https://example.com/', false],
  ])('%s vs %s -> %s', (pattern, url, expected) => {
    expect(matchPattern(pattern, url)).toBe(expected);
  });
});

describe('page-shape predicates', () => {
  it('hasLongVideo is true only for a finite video of 5 seconds or longer', () => {
    expect(hasLongVideo(doc({ videos: [videoEl({ duration: 6 })] }))).toBe(true);
    expect(hasLongVideo(doc({ videos: [videoEl({ duration: 5 })] }))).toBe(true);
    expect(hasLongVideo(doc({ videos: [videoEl({ duration: 4 })] }))).toBe(false);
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
    expect(readVideoState(doc({ videos: [videoEl({ duration: 4 })] }), '', 0)).toBeNull();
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

const CONNECTOR_DIR = fileURLToPath(new URL('.', import.meta.url));

/** Module file names, without extension, of every connector on disk. */
function connectorModules(): string[] {
  return readdirSync(CONNECTOR_DIR)
    .filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts') && name !== 'index.ts')
    .map((name) => name.replace(/\.ts$/, ''))
    .sort();
}

/** Reached by page shape once the registry has declined, never by a match pattern. */
const PAGE_SHAPE_CONNECTORS = ['generic-reading', 'generic-video'];

/**
 * Modules that are on disk but that nothing can select, each for a reason worth stating rather
 * than a bare count:
 * - `mangastream`'s `read()` is the generic reading read with the kind overridden, so those
 *   pages already resolve through `generic-reading` without it.
 */
const UNREACHABLE = ['mangastream'];

/**
 * Files in this directory that are not connectors: shared helpers the theme connectors import.
 * Listing them keeps the accounting above honest; a new file is either a connector that must be
 * selectable or an entry here saying why it is not.
 */
// youtube-music is called by the YouTube connector for the reserved music origin.
const SUPPORT = ['cms-globals', 'youtube-music'];

/** A page whose only signal is its own metadata: schema.org `Book` JSON-LD, or `og:type=books.book`. */
function bookPage(): DocumentLike {
  return {
    title: 'The Quiet Kingdom | Goodreads',
    querySelector: (selector: string) =>
      selector === 'meta[property="og:type"]' ? { getAttribute: () => 'books.book' } : null,
    querySelectorAll: (selector: string) =>
      selector === 'script[type="application/ld+json"]' ? [] : Array.from({ length: 4 }),
  };
}

describe('connector registry', () => {
  it('accounts for every connector module in this directory', () => {
    const accounted = [
      ...connectors.map((connector) => connector.id),
      ...themeTemplateIds,
      ...documentTemplateIds,
      ...PAGE_SHAPE_CONNECTORS,
      ...UNREACHABLE,
      ...SUPPORT,
    ].sort();

    // A module missing from the right-hand list is a connector nothing can ever select: it
    // compiles, its own tests pass, and it never runs on a page (CS-059).
    expect(connectorModules()).toEqual(accounted);
  });

  it('gives every registered connector at least one pattern to claim', () => {
    for (const connector of connectors) {
      expect(connector.matches.length).toBeGreaterThan(0);
    }
  });

  it('keeps dynamic last so a specific connector always wins the same origin', () => {
    expect(connectors.at(-1)?.id).toBe('dynamic');
  });

  it('never lists a pattern twice, and no two specific connectors share one', () => {
    const owners = new Map<string, string>();
    const clashes: string[] = [];

    for (const connector of connectors) {
      const own = new Set<string>();
      for (const pattern of connector.matches) {
        if (own.has(pattern)) clashes.push(`${connector.id} lists ${pattern} twice`);
        own.add(pattern);
        // dynamic sits last precisely so it can re-claim origins the specific connectors own;
        // array order is what makes the specific one win.
        if (connector.id === 'dynamic') continue;
        const owner = owners.get(pattern);
        if (owner) clashes.push(`${connector.id} and ${owner} both claim ${pattern}`);
        else owners.set(pattern, connector.id);
      }
    }

    expect(clashes).toEqual([]);
  });

  it('resolves a registered site connector through the shipped registry', () => {
    const pick = (url: string) => pickConnector(url, doc({}), undefined)?.id;

    expect(pick('https://www.royalroad.com/fiction/1/chapter/2')).toBe('royal-road');
    expect(pick('https://archiveofourown.org/works/1/chapters/2')).toBe('ao3');
  });

  it('lets a specific connector win an origin that dynamic also claims', () => {
    expect(pickConnector('https://www.netflix.com/watch/1', doc({}), undefined)?.id).toBe(
      'netflix',
    );
  });

  it('falls back to dynamic for a domain only its list covers', () => {
    expect(pickConnector('https://fmovies.to/film/1', doc({}), undefined)?.id).toBe('dynamic');
  });

  it('selects the book template on a book page with no pattern of its own', () => {
    expect(pickConnector('https://www.goodreads.com/book/show/1', bookPage(), undefined)?.id).toBe(
      'book-template',
    );
  });

  it('leaves the book template out of ordinary reader pages', () => {
    expect(pickConnector('https://plain.example/', doc({ paragraphs: 4 }), undefined)?.id).toBe(
      'generic-reading',
    );
  });

  describe('community connectors integration', () => {
    it('ignores previously accepted community connectors', async () => {
      const { createCommunityConnectorRepository, setActiveRepository, loadCommunityRepository } =
        await import('../core/community-connector-repository');
      const { getAllConnectors } = await import('./index');

      const repo = createCommunityConnectorRepository('https://example.com/repo.json', true);
      const validSig = 'legacy-signature';
      repo.enabled = true;

      repo.connectors.push({
        id: 'valid-comm-site',
        kind: 'movie',
        matches: ['*://comm-video.example.com/*'],
        titleSelector: 'h1',
        videoSelector: 'video',
        signature: validSig,
      });

      repo.connectors.push({
        id: 'unsigned-site',
        kind: 'movie',
        matches: ['*://unsigned.example.com/*'],
        titleSelector: 'h1',
        videoSelector: 'video',
      });

      repo.connectors.push({
        id: 'fake-signed-site',
        kind: 'movie',
        matches: ['*://fake.example.com/*'],
        titleSelector: 'h1',
        videoSelector: 'video',
        signature: 'bad-signature',
      });

      await browser.storage.local.set({ communityRepo: repo });
      setActiveRepository(repo);
      try {
        const all = getAllConnectors();
        const ids = all.map((c) => c.id);
        expect(ids).not.toContain('valid-comm-site');
        expect(ids).not.toContain('unsigned-site');
        expect(ids).not.toContain('fake-signed-site');

        // Cached definitions must not be selectable.
        const picked = pickConnector('https://comm-video.example.com/watch/123', doc({}));
        expect(picked).toBeNull();
        await loadCommunityRepository();
        expect((await browser.storage.local.get('communityRepo')).communityRepo).toBeUndefined();
      } finally {
        setActiveRepository(null);
      }
    });
  });
});

describe('DEF-024 registry trust boundary', () => {
  it.each([
    ['https://example.com@unrelated.test/*', 'https://example.com@unrelated.test/watch'],
    ['https://*.example.com/*', 'https://unrelated.test@sub.example.com/watch'],
    ['https://example..com/*', 'https://example..com/watch'],
  ])('rejects malformed or credential-bearing authority %s', (pattern, href) => {
    expect(matchPattern(pattern, href)).toBe(false);
  });

  it('ignores a connector with an empty identity', () => {
    const invalid = siteConnector('', ['https://example.com/*']);
    const valid = siteConnector('valid', ['https://example.com/*']);
    expect(pickConnector('https://example.com/watch', doc({}), [invalid, valid])).toBe(valid);
  });

  it('does not select ambiguous duplicate connector identities', () => {
    const a = siteConnector('duplicate', ['https://example.com/*']);
    const b = siteConnector('duplicate', ['https://unrelated.test/*']);
    const valid = siteConnector('valid', ['https://example.com/*']);
    expect(pickConnector('https://example.com/watch', doc({}), [a, b, valid])).toBe(valid);
  });

  it('isolates a malformed connector record without losing valid routing', () => {
    const invalid = { id: 'broken', kind: 'movie', read: () => null } as unknown as Connector;
    const valid = siteConnector('valid', ['https://example.com/*']);
    expect(() =>
      pickConnector('https://example.com/watch', doc({}), [invalid, valid]),
    ).not.toThrow();
    expect(pickConnector('https://example.com/watch', doc({}), [invalid, valid])).toBe(valid);
  });

  it('does not reuse a prior connector after it is removed from the registry', () => {
    const valid = siteConnector('valid', ['https://example.com/*']);
    const registry = [valid];
    expect(pickConnector('https://example.com/watch', doc({}), registry)).toBe(valid);
    registry.pop();
    expect(pickConnector('https://example.com/watch', doc({}), registry)).toBeNull();
    expect(pickConnector('https://unrelated.test/watch', doc({}), registry)).toBeNull();
  });

  it('routes generic manga and webtoon readers to manga rather than novels', () => {
    const page = doc({ paragraphs: 5, images: 8 });
    expect(pickConnector('https://mangapill.com/chapters/123', page)?.kind).toBe('manga');
    expect(pickConnector('https://tapas.io/episode/123', page)?.kind).toBe('manga');
  });

  it('does not mistake a known video site landing page for a novel', () => {
    expect(pickConnector('https://vimeo.com/', doc({ paragraphs: 5 }))).toBeNull();
    expect(pickConnector('https://www.goodreads.com/', doc({ paragraphs: 5 }))).toBeNull();
  });

  it('preserves anime classification for generic playback on an anime catalog site', () => {
    const page = doc({ videos: [videoEl()] });
    expect(pickConnector('https://www.hidive.com/watch/1', page)?.kind).toBe('anime');
  });

  it('routes a readable web novel page to a reading connector, not a movie identity', () => {
    const selected = pickConnector(
      'https://www.webnovel.com/book/example/chapter-12',
      doc({ paragraphs: 5 }),
    );
    expect(selected?.kind).toBe('novel');
  });
});

describe('DEF-025 generic video evidence', () => {
  it.each([Number.NaN, Number.POSITIVE_INFINITY, -1, 0])(
    'rejects invalid duration %s',
    (duration) => {
      expect(
        readVideoState(doc({ videos: [videoEl({ duration })] }), 'https://example.com/', 1),
      ).toBeNull();
    },
  );

  it.each([Number.NaN, Number.POSITIVE_INFINITY, -1])(
    'rejects invalid playback position %s rather than fabricating progress',
    (currentTime) => {
      expect(
        readVideoState(doc({ videos: [videoEl({ currentTime })] }), 'https://example.com/', 1),
      ).toBeNull();
    },
  );

  it('does not emit a media state with a blank title', () => {
    expect(
      readVideoState(doc({ title: '  ', videos: [videoEl()] }), 'https://example.com/', 1),
    ).toBeNull();
  });

  it('rejects a negative capture timestamp', () => {
    expect(readVideoState(doc({ videos: [videoEl()] }), 'https://example.com/', -1)).toBeNull();
  });

  it('uses TVEpisode metadata in a JSON-LD type array', () => {
    const base = doc({ videos: [videoEl()] });
    const page: DocumentLike = {
      ...base,
      querySelectorAll(selector) {
        if (selector === 'script[type="application/ld+json"]') {
          return [
            videoEl({
              textContent: JSON.stringify({
                '@type': ['Thing', 'TVEpisode'],
                name: 'Actual episode',
                episodeNumber: 4,
              }),
            }),
          ];
        }
        return base.querySelectorAll(selector);
      },
    };
    expect(readVideoState(page, 'https://example.com/watch', 1)).toMatchObject({
      kind: 'show',
      rawTitle: 'Actual episode',
      episode: 4,
    });
  });
});
