import { describe, expect, it } from 'vitest';
import {
  customRules,
  customSelectorsValid,
  explicitCustomChapter,
  readCustomReader,
  readCustomLongform,
  customCaptureMatches,
  matchingCustomRule,
  readCustomVideo,
  type CustomVideoRule,
} from './custom-video';

const rule: CustomVideoRule = {
  origin: 'https://example.com',
  path: '/watch',
  titleSelector: 'h1',
  playerSelector: 'video',
};
function documentFixture(count = 1, duration = 100, seeking = false, rendered?: boolean): Document {
  const player = {
    tagName: 'VIDEO',
    duration,
    currentTime: 50,
    paused: false,
    seeking,
    ended: false,
    readyState: 4,
    getBoundingClientRect: () => ({ width: 500, height: 250 }),
    checkVisibility: rendered === undefined ? undefined : () => rendered,
  };
  return {
    querySelectorAll: (selector: string) =>
      selector === 'h1'
        ? [{ textContent: 'Fixture title' }]
        : Array.from({ length: count }, () => player),
  } as unknown as Document;
}
describe('custom video connector', () => {
  it('matches path boundaries and exact origin, and reserves YouTube', () => {
    expect(matchingCustomRule('https://example.com/watch/1', [rule])).toEqual(rule);
    expect(matchingCustomRule('https://example.com/watcher', [rule])).toBeUndefined();
    expect(matchingCustomRule('https://example.com.evil.test/watch', [rule])).toBeUndefined();
    expect(() => customRules([{ ...rule, origin: 'https://music.youtube.com' }])).toThrow();
    expect(() => customRules([rule, rule])).toThrow();
  });
  it('requires one real finite player and title; treats seeking as paused', () => {
    const url = rule.origin + '/watch/1';
    expect(readCustomVideo(documentFixture(), url, rule, 1000)).toMatchObject({
      connectorId: 'custom-video',
      progress: 0.5,
      paused: false,
    });
    expect(readCustomVideo(documentFixture(2), url, rule, 1000)).toBeNull();
    expect(readCustomVideo(documentFixture(1, Infinity), url, rule, 1000)).toBeNull();
    expect(readCustomVideo(documentFixture(1, 100, true), url, rule, 1000)?.paused).toBe(true);
  });
  it('does not track an explicit selector while the selected player is not rendered', () => {
    const url = rule.origin + '/watch/1';
    expect(readCustomVideo(documentFixture(1, 100, false, false), url, rule, 1000)).toBeNull();
    expect(readCustomVideo(documentFixture(1, 100, false, true), url, rule, 1000)?.paused).toBe(
      false,
    );
  });
});

describe('custom reader boundaries', () => {
  const readerRule: CustomVideoRule = { ...rule, kind: 'novel', chapterSelector: '.chapter' };
  function readerFixture(hidden = false, count = 1, rendered = true): Document {
    const reader = {
      textContent: 'Chapter body '.repeat(20),
      checkVisibility: () => rendered,
      getBoundingClientRect: () => ({ top: -100, bottom: 900, height: 1000, width: 400 }),
      closest: () => null,
    };
    return {
      hidden,
      hasFocus: () => true,
      defaultView: {
        innerHeight: 500,
        getComputedStyle: () => ({
          display: 'block',
          visibility: 'visible',
          opacity: '1',
          overflowY: 'visible',
        }),
      },
      querySelectorAll: (selector: string) =>
        selector === 'h1'
          ? [{ textContent: 'Book' }]
          : selector === '.chapter'
            ? [{ textContent: 'Chapter 12.5' }]
            : Array.from({ length: count }, () => reader),
    } as unknown as Document;
  }
  it('requires explicit chapter markers, not arbitrary titles or UUIDs', () => {
    expect(explicitCustomChapter('Chapter 12.5')).toBe(12.5);
    expect(explicitCustomChapter('Book 2026')).toBeUndefined();
    expect(explicitCustomChapter('Chapter 0')).toBeUndefined();
  });
  it('uses the chapter surface, pauses hidden documents, and rejects ambiguous selectors', () => {
    const url = rule.origin + '/watch/1';
    const state = readCustomReader(readerFixture(), url, readerRule, 1000);
    expect(state).toMatchObject({
      connectorId: 'custom-reader',
      chapter: 12.5,
      progress: 0.6,
      paused: false,
    });
    expect(customCaptureMatches(state!, readerRule)).toBe(true);
    expect(customCaptureMatches({ ...state!, connectorId: 'generic-reading' }, readerRule)).toBe(
      false,
    );
    expect(readCustomReader(readerFixture(true), url, readerRule, 1000)?.paused).toBe(true);
    expect(readCustomReader(readerFixture(false, 1, false), url, readerRule, 1000)).toMatchObject({
      paused: true,
      progress: 0,
    });
    expect(readCustomReader(readerFixture(false, 2), url, readerRule, 1000)).toBeNull();
  });
});

describe('explicit local audio in one open shadow root', () => {
  const scoped = {
    ...rule,
    kind: 'audio-shadow',
    playerSelector: 'audio',
    shadowHostSelector: '#audio-host',
  } as const;
  const url = scoped.origin + scoped.path;
  function documentFor({
    mode = 'open',
    hosts = 1,
    connected = true,
    mediaKeys = null as object | null,
    currentSrc = 'https://audio.example/item.ogg',
    focus = true,
  } = {}): Document {
    const surface = {
      tagName: 'AUDIO',
      isConnected: true,
      mediaKeys,
      currentSrc,
      duration: 90,
      currentTime: 45,
      paused: false,
      seeking: false,
      ended: false,
      muted: false,
      volume: 1,
      readyState: 4,
    };
    const shadowRoot = {
      mode,
      querySelectorAll: (selector: string) =>
        selector === 'h1' ? [{ textContent: 'Selected track' }] : [surface],
    };
    return {
      hidden: false,
      hasFocus: () => focus,
      querySelectorAll: (selector: string) =>
        selector === '#audio-host'
          ? Array.from({ length: hosts }, () => ({ isConnected: connected, shadowRoot }))
          : selector === 'h1'
            ? [{ textContent: 'Unrelated page title' }]
            : [surface],
    } as unknown as Document;
  }

  it('reads only the explicit host and retains the separate native audio route', () => {
    expect(customSelectorsValid(documentFor(), scoped)).toBe(true);
    expect(readCustomLongform(documentFor(), url, scoped, 1000)).toMatchObject({
      connectorId: 'custom-audio',
      rawTitle: 'Selected track',
      progress: 0.5,
      paused: false,
    });
    expect(
      readCustomLongform(
        documentFor(),
        url,
        { ...scoped, kind: 'audio', shadowHostSelector: undefined },
        1000,
      ),
    ).toMatchObject({ rawTitle: 'Unrelated page title' });
    expect(() => customRules([{ ...scoped, shadowHostSelector: undefined }])).toThrow();
    expect(() => customRules([{ ...scoped, kind: 'audio' }])).toThrow();
    expect(() => customRules([{ ...scoped, kind: 'movie' }])).toThrow();
    expect(() => customRules([{ ...scoped, shadowHostSelector: 'x'.repeat(301) }])).toThrow();
  });

  it('keeps explicitly selected podcasts separate from general audio and refuses non-exact pages', () => {
    const podcast = { ...scoped, kind: 'podcast-shadow' } as const;
    expect(customRules([podcast])).toEqual([podcast]);
    const state = readCustomLongform(documentFor(), url, podcast, 1000);
    expect(state).toMatchObject({ connectorId: 'custom-podcast', progress: 0.5 });
    expect(customCaptureMatches(state!, podcast)).toBe(true);
    expect(customCaptureMatches(state!, scoped)).toBe(false);
    expect(customCaptureMatches(state!)).toBe(false);
    expect(() => customRules([{ ...podcast, shadowHostSelector: undefined }])).toThrow();
    expect(() => customRules([{ ...podcast, path: '/episode/*' }])).toThrow();
    expect(readCustomLongform(documentFor(), url + '?q=other', podcast, 1000)).toBeNull();
    expect(readCustomLongform(documentFor({ mode: 'closed' }), url, podcast, 1000)).toBeNull();
    expect(readCustomLongform(documentFor({ mediaKeys: {} }), url, podcast, 1000)).toBeNull();
    expect(readCustomLongform(documentFor({ hosts: 2 }), url, podcast, 1000)).toBeNull();
  });

  it('never falls back to an unrelated DOM element, closed/ambiguous root or protected source', () => {
    for (const options of [
      { mode: 'closed' },
      { hosts: 0 },
      { hosts: 2 },
      { connected: false },
      { mediaKeys: {} },
      { currentSrc: 'blob:https://audio.example/fixture' },
      { currentSrc: 'https://account:private@audio.example/item' },
    ]) {
      expect(readCustomLongform(documentFor(options), url, scoped, 1000)).toBeNull();
    }
    expect(readCustomLongform(documentFor(), url + '?preview=1', scoped, 1000)).toBeNull();
    expect(readCustomLongform(documentFor(), url + '#play', scoped, 1000)).toBeNull();
    expect(readCustomLongform(documentFor({ focus: false }), url, scoped, 1000)?.paused).toBe(true);
  });
});
