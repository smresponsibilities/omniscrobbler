import { afterEach, describe, expect, it, vi } from 'vitest';
import { hasVisibleLoadedPanel } from './generic-reading';
import { mangadex } from './mangadex';
import { webtoons } from './webtoons';

const rect = { top: 10, bottom: 100, left: 0, right: 100, width: 100, height: 90 };
const panel = (overrides = {}) => ({
  complete: true,
  naturalWidth: 100,
  naturalHeight: 100,
  getBoundingClientRect: () => rect,
  ...overrides,
});
const attr = (values: Record<string, string>) => ({
  getAttribute: (name: string) => values[name] ?? null,
  textContent: values.text ?? '',
});
function page(href: string, images: unknown[], selectors: Record<string, unknown>) {
  vi.stubGlobal('location', { href });
  vi.stubGlobal('window', {
    innerHeight: 800,
    innerWidth: 1000,
    getComputedStyle: (element: Element) => getComputedStyle(element),
  });
  vi.stubGlobal('document', {
    title: 'Example series',
    querySelector: (selector: string) => selectors[selector] ?? null,
    querySelectorAll: () => images,
  });
  vi.stubGlobal('getComputedStyle', () => ({
    visibility: 'visible',
    display: 'block',
    opacity: '1',
    overflowY: 'visible',
  }));
}

afterEach(() => vi.unstubAllGlobals());

describe('manga reader runtime evidence', () => {
  it('does not treat unloaded, broken or offscreen images as consumption', () => {
    page(
      'https://mangadex.org',
      [
        panel({ complete: false }),
        panel({ naturalWidth: 0 }),
        panel({ getBoundingClientRect: () => ({ ...rect, top: 900, bottom: 990 }) }),
      ],
      {},
    );
    expect(hasVisibleLoadedPanel('img')).toBe(false);
  });

  it('rejects a loaded panel hidden by an ancestor', () => {
    const parent = { parentElement: null, getBoundingClientRect: () => rect };
    const image = panel({ parentElement: parent });
    page('https://mangadex.org', [image], {});
    vi.stubGlobal('getComputedStyle', (element: unknown) => ({
      visibility: 'visible',
      display: 'block',
      opacity: element === parent ? '0' : '1',
      overflowX: 'visible',
      overflowY: 'visible',
    }));
    expect(hasVisibleLoadedPanel('img')).toBe(false);
  });

  it('rejects decoded panels whose visible-looking layout has skipped rendering', () => {
    page('https://mangadex.org', [panel({ checkVisibility: () => false })], {});
    expect(hasVisibleLoadedPanel('img')).toBe(false);
  });

  it('rejects a loaded panel outside its clipping ancestor', () => {
    const parent = {
      parentElement: null,
      getBoundingClientRect: () => ({ ...rect, top: 200, bottom: 290 }),
    };
    const image = panel({ parentElement: parent });
    page('https://mangadex.org', [image], {});
    vi.stubGlobal('getComputedStyle', (element: unknown) => ({
      visibility: 'visible',
      display: 'block',
      opacity: '1',
      overflowX: 'visible',
      overflowY: element === parent ? 'hidden' : 'visible',
    }));
    expect(hasVisibleLoadedPanel('img')).toBe(false);
  });

  it('accepts a partially visible panel inside a scrollable ancestor', () => {
    const parent = {
      parentElement: null,
      getBoundingClientRect: () => ({ ...rect, top: 50, bottom: 140 }),
    };
    page('https://mangadex.org', [panel({ parentElement: parent })], {});
    vi.stubGlobal('getComputedStyle', (element: unknown) => ({
      visibility: 'visible',
      display: 'block',
      opacity: '1',
      overflowX: 'visible',
      overflowY: element === parent ? 'auto' : 'visible',
    }));
    expect(hasVisibleLoadedPanel('img')).toBe(true);
  });

  it('does not promote a MangaDex page without a counter to full chapter progress', () => {
    page('https://mangadex.org/chapter/12345678-1234-1234-1234-123456789abc', [panel()], {
      '.md--reader-header .reader--header-manga': attr({ text: 'Example' }),
      '.md--reader-header .reader--meta.chapter': attr({ text: 'Ch. 2' }),
      '.md--reader-pages .md--page img[src]': attr({ src: 'page.png' }),
    });
    expect(mangadex.read()).toMatchObject({ chapter: 2, progress: 0, paused: false });
  });

  it('uses Webtoons reader geometry and pauses on unloaded panels', () => {
    const selectors = {
      '#_imageList': {
        getBoundingClientRect: () => ({ ...rect, top: -100, bottom: 1900, height: 2000 }),
        checkVisibility: () => true,
        closest: () => null,
      },
      '#_imageList img[data-url]:not([data-url=""]), #_imageList img[src]:not([src=""])': attr({
        'data-url': 'panel.png',
      }),
    };
    const href = 'https://www.webtoons.com/en/fantasy/series/ep-2/viewer';
    page(href, [panel({ complete: false })], selectors);
    expect(webtoons.read()).toMatchObject({ chapter: 2, progress: 0.45, paused: true });
    page(href, [panel()], selectors);
    expect(webtoons.read()).toMatchObject({ chapter: 2, progress: 0.45, paused: false });
  });
});
