import { describe, expect, it, vi } from 'vitest';
import type { Connector, MediaState, ScrobbleEvent } from '../types';
import {
  inspectStructuredLocalFallback,
  STRUCTURED_READING_KIND,
  STRUCTURED_VIDEO_KIND,
  STRUCTURED_READING_ID,
  STRUCTURED_VIDEO_ID,
  withStructuredFallback,
} from './structured-local-fallback';
import {
  customCaptureMatches,
  matchingCustomRule,
  longformCategory,
  readCustomLongform,
  validCustomRule,
  type CustomVideoRule,
} from './custom-video';
import { allowedCandidates } from './site-policy';
import { trustedContent } from './message-boundary';

const origin = 'https://samples.example';
const path = '/exact-item';
const url = origin + path;
const videoSource = origin + '/native.mp4';

function fixture({
  graph,
  urlOverride = url,
  focused = true,
  articlePatch = {},
  videoPatch = {},
  type = 'reading',
  count = 1,
}: {
  graph: unknown;
  urlOverride?: string;
  focused?: boolean;
  articlePatch?: Record<string, unknown>;
  videoPatch?: Record<string, unknown>;
  type?: 'reading' | 'video';
  count?: number;
}) {
  const article = {
    isConnected: true,
    textContent: 'Readable local synthetic text. '.repeat(27),
    checkVisibility: () => true,
    closest: () => null,
    getBoundingClientRect: () => ({ top: -80, bottom: 800, height: 880, width: 550 }),
    ...articlePatch,
  };
  const doc = {
    URL: urlOverride,
    hidden: false,
    hasFocus: () => focused,
    querySelector: () => (type === 'reading' ? article : null),
    querySelectorAll: (selector: string) => {
      if (selector.startsWith('script')) return [{ textContent: JSON.stringify(graph) }];
      if (selector === 'article') return type === 'reading' ? Array(count).fill(article) : [];
      return type === 'video' ? Array(count).fill(video) : [];
    },
    defaultView: {
      innerHeight: 400,
      getComputedStyle: () => ({
        display: 'block',
        visibility: 'visible',
        opacity: '1',
        overflowY: 'visible',
      }),
    },
  } as unknown as Document;
  const video = {
    tagName: 'VIDEO',
    ownerDocument: doc,
    controls: true,
    isConnected: true,
    loop: false,
    autoplay: false,
    mediaKeys: null,
    srcObject: null,
    closest: () => null,
    checkVisibility: () => true,
    duration: 55,
    currentTime: 10,
    readyState: 4,
    volume: 1,
    currentSrc: videoSource,
    getBoundingClientRect: () => ({ width: 420, height: 230 }),
    ...videoPatch,
  };
  return doc;
}

const articleEntry = {
  '@type': 'https://schema.org/TechArticle',
  headline: 'A reviewed structured article',
  mainEntityOfPage: { '@id': url },
};
const videoEntry = {
  '@type': 'https://schema.org/VideoObject',
  name: 'A reviewed structured video',
  url,
  contentUrl: videoSource,
};

function rule(
  kind: typeof STRUCTURED_READING_KIND | typeof STRUCTURED_VIDEO_KIND,
): CustomVideoRule {
  return {
    origin,
    path,
    kind,
    titleSelector: 'script[type="application/ld+json"]',
    playerSelector: kind === STRUCTURED_READING_KIND ? 'article' : 'video[controls]',
    writeRevision: '21540ff1-ac5e-4542-acaa-f3af2055a992',
  };
}

describe('exact structured reading fallback', () => {
  it('reads bounded, page-bound article metadata and foreground scroll independently', () => {
    const graph = {
      '@graph': [{ '@type': 'Organization', name: 'decoy' }, { mainEntity: articleEntry }],
    };
    const doc = fixture({ graph });
    expect(inspectStructuredLocalFallback(origin, path, STRUCTURED_READING_KIND, doc)).toEqual({
      rawTitle: articleEntry.headline,
      paused: false,
    });
    const current = rule(STRUCTURED_READING_KIND);
    expect(readCustomLongform(doc, url, current, 42)).toMatchObject({
      connectorId: STRUCTURED_READING_ID,
      kind: 'movie',
      rawTitle: articleEntry.headline,
      paused: false,
    });
    expect(
      inspectStructuredLocalFallback(
        origin,
        path,
        STRUCTURED_READING_KIND,
        fixture({ graph, focused: false }),
      )?.paused,
    ).toBe(true);
  });

  it('does not treat other pages, ambiguity, unrendered article or thin page as evidence', () => {
    for (const override of [
      fixture({ graph: [articleEntry, articleEntry] }),
      fixture({ graph: { ...articleEntry, mainEntityOfPage: 'https://other.example/item' } }),
      fixture({ graph: { ...articleEntry, url: origin + '/contradictory' } }),
      fixture({ graph: articleEntry, urlOverride: url + '?private=1' }),
      fixture({ graph: articleEntry, urlOverride: url + '#anchor' }),
      fixture({ graph: articleEntry, articlePatch: { checkVisibility: () => false } }),
      fixture({ graph: articleEntry, articlePatch: { textContent: 'thin' } }),
      fixture({ graph: articleEntry, count: 2 }),
      fixture({ graph: { '@graph': Array(25).fill(articleEntry) } }),
    ])
      expect(
        inspectStructuredLocalFallback(origin, path, STRUCTURED_READING_KIND, override),
      ).toBeNull();
  });
});
describe('exact structured native video fallback', () => {
  it('requires the same-origin content URL and neither treats metadata as play nor misroutes it', () => {
    const graph = { '@type': 'WebPage', mainEntity: videoEntry };
    const doc = fixture({ graph, type: 'video' });
    const current = rule(STRUCTURED_VIDEO_KIND);
    const state = readCustomLongform(doc, url, current, 56)!;
    expect(state).toMatchObject({
      connectorId: STRUCTURED_VIDEO_ID,
      kind: 'movie',
      rawTitle: videoEntry.name,
      position: 10,
      duration: 55,
      paused: false,
    });
    expect(longformCategory(state.connectorId)).toBe('video');
    expect(customCaptureMatches(state, current, current.writeRevision)).toBe(true);
    expect(customCaptureMatches(state, current, crypto.randomUUID())).toBe(false);
    expect(customCaptureMatches(state, rule(STRUCTURED_READING_KIND), current.writeRevision)).toBe(
      false,
    );
    expect(customCaptureMatches(state, undefined, current.writeRevision)).toBe(false);
    expect(
      customCaptureMatches({ ...state, url: url + '?other' }, current, current.writeRevision),
    ).toBe(false);
    expect(
      allowedCandidates({ state } as ScrobbleEvent, [{ id: 'trakt' }, { id: 'webhook' }], []),
    ).toEqual([]);
    expect(
      readCustomLongform(
        fixture({ graph, type: 'video', videoPatch: { paused: true } }),
        url,
        current,
        55,
      )?.paused,
    ).toBe(true);
  });
  it.each([
    { mediaKeys: {} },
    { srcObject: {} },
    { loop: true },
    { autoplay: true },
    { controls: false },
    { currentSrc: origin + '/wrong.mp4' },
    { currentSrc: 'blob:' + origin + '/fixture' },
    { getBoundingClientRect: () => ({ width: 100, height: 40 }) },
    { duration: Infinity },
  ])('declines unsupported player %j rather than making a synthetic observation', (videoPatch) => {
    expect(
      inspectStructuredLocalFallback(
        origin,
        path,
        STRUCTURED_VIDEO_KIND,
        fixture({ graph: videoEntry, type: 'video', videoPatch }),
      ),
    ).toBeNull();
  });
});

it('does not override a dedicated/custom connector or a generic already returning a state', () => {
  const valid = rule(STRUCTURED_VIDEO_KIND);
  const fallback = vi.fn(() =>
    readCustomLongform(fixture({ graph: videoEntry, type: 'video' }), url, valid, 42),
  );
  const current = {
    id: 'dedicated',
    matches: [],
    kind: 'movie',
    read: () => null,
  } satisfies Connector;
  const generic = { ...current, id: 'generic-video', read: vi.fn<Connector['read']>() };
  expect(withStructuredFallback(current, generic, fallback)).toBe(current);
  expect(withStructuredFallback(current, generic, fallback).read()).toBeNull();
  expect(fallback).not.toHaveBeenCalled();
  const real = {
    connectorId: 'generic-video',
    kind: 'movie',
    url,
    rawTitle: 'Built-in result',
    capturedAt: 42,
    progress: 0.4,
    paused: false,
  } satisfies MediaState;
  generic.read.mockReturnValueOnce(real);
  expect(withStructuredFallback(generic, generic, fallback).read()).toBe(real);
  expect(fallback).not.toHaveBeenCalled();
  generic.read.mockReturnValueOnce(null);
  expect(withStructuredFallback(generic, generic, fallback).read()?.connectorId).toBe(
    STRUCTURED_VIDEO_ID,
  );
  expect(fallback).toHaveBeenCalledOnce();
  expect(customCaptureMatches(real, valid)).toBe(true);
  expect(validCustomRule(valid)).toBe(true);
  expect(validCustomRule({ ...valid, origin: 'https://www.netflix.com' })).toBe(false);
  expect(validCustomRule({ ...valid, path: '/exact-item/*' })).toBe(false);
  expect(matchingCustomRule(url + '?unapproved', [valid])).toBeUndefined();
  expect(
    trustedContent(
      { id: 'app', url, frameId: 0, tab: { id: 1, url, incognito: true } },
      'app',
      url,
    ),
  ).toBe(false);
});
