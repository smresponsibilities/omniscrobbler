import { describe, expect, it } from 'vitest';
import {
  customRules,
  explicitCustomChapter,
  readCustomReader,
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
