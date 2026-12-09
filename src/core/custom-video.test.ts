import { describe, expect, it } from 'vitest';
import {
  customRules,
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
function documentFixture(count = 1, duration = 100, seeking = false): Document {
  const player = {
    tagName: 'VIDEO',
    duration,
    currentTime: 50,
    paused: false,
    seeking,
    ended: false,
    readyState: 4,
    getBoundingClientRect: () => ({ width: 500, height: 250 }),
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
});
