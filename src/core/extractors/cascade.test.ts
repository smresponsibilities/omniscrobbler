import { DOMParser } from 'linkedom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CascadeImplementation, ExtractInput } from './cascade-contract';

const modules = import.meta.glob<CascadeImplementation>('./cascade-engine.ts', { eager: true });

beforeEach(() => vi.stubGlobal('DOMParser', DOMParser));
afterEach(() => vi.unstubAllGlobals());

function api() {
  const module = modules['./cascade-engine.ts'];
  if (!module) throw new Error('CS-106 red-first: missing cascade-engine.ts');
  return module;
}

function fixture(overrides: Partial<ExtractInput> = {}): ExtractInput {
  return {
    html: '<main><h1 class="title" data-kind="movie">Fixture Movie</h1></main>',
    url: 'https://fixture.invalid/watch/movie?token=PRIVATE#SECRET',
    documentTitle: 'Fixture Movie',
    selectorVersion: 1,
    selectors: ['h1.title'],
    ...overrides,
  };
}

describe('CS-106 extraction cascade', () => {
  it('prioritizes valid MediaSession over conflicting DOM title', () => {
    expect(
      api().extract(
        fixture({ mediaSession: { title: 'Structured Film', kind: 'movie' } }),
        vi.fn(),
      ),
    ).toEqual({ title: 'Structured Film', kind: 'movie', tierUsed: 1 });
  });

  it('extracts typed JSON-LD before selectors', () => {
    const html = '<script type="application/ld+json">{"@type":"Movie","name":"JSON Film"}</script>';
    expect(api().extract(fixture({ html }), vi.fn())).toMatchObject({
      title: 'JSON Film',
      kind: 'movie',
      tierUsed: 1,
    });
  });

  it('extracts OpenGraph video metadata when JSON-LD is absent', () => {
    const html =
      '<meta property="og:type" content="video.movie"><meta property="og:title" content="OG Film">';
    expect(api().extract(fixture({ html }), vi.fn())).toMatchObject({
      title: 'OG Film',
      tierUsed: 1,
    });
  });

  it('uses the versioned selector for valid typed DOM metadata', () => {
    expect(api().extract(fixture(), vi.fn())).toEqual({
      title: 'Fixture Movie',
      kind: 'movie',
      tierUsed: 2,
    });
  });

  it('recovers from selector drift with typed structured metadata', () => {
    const html =
      '<script type="application/ld+json">{"@type":"Movie","name":"Drift Film"}</script><h2 class="new-title">Wrong</h2>';
    expect(api().extract(fixture({ html, selectorVersion: 2 }), vi.fn())).toMatchObject({
      title: 'Drift Film',
      tierUsed: 1,
    });
  });

  it('recovers from selector drift using a recognized safe path and document title', () => {
    const html = '<main><h2 class="new-title">Fixture Movie</h2></main>';
    expect(api().extract(fixture({ html, selectorVersion: 2 }), vi.fn())).toMatchObject({
      title: 'Fixture Movie',
      tierUsed: 3,
    });
  });

  it('falls through malformed JSON-LD without throwing or treating it as a title', () => {
    const html = '<script type="application/ld+json">{broken}</script>' + fixture().html;
    expect(api().extract(fixture({ html }), vi.fn())).toMatchObject({ tierUsed: 2 });
  });

  it('fails closed on generic login pages and unrecognized routes', () => {
    expect(
      api().extract(
        fixture({
          html: '<h1>Login</h1>',
          url: 'https://fixture.invalid/login',
          documentTitle: 'Login',
        }),
        vi.fn(),
      ),
    ).toBeNull();
  });

  it('projects only tier and enumerated reason without query or fragment leakage', () => {
    const diagnostic = vi.fn();
    api().extract(fixture({ html: '' }), diagnostic);
    expect(diagnostic).toHaveBeenCalledExactlyOnceWith({
      tierUsed: 3,
      fallbackReason: 'selector-missing',
    });
    expect(JSON.stringify(diagnostic.mock.calls)).not.toMatch(/PRIVATE|SECRET|fixture.invalid/);
  });

  it('never uses network telemetry to evaluate a fixture', () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('network forbidden'));
    try {
      expect(api().extract(fixture(), vi.fn())).not.toBeNull();
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      fetch.mockRestore();
    }
  });
});
