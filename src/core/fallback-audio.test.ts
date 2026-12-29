import { describe, expect, it } from 'vitest';
import {
  FALLBACK_AUDIO_ID,
  FALLBACK_AUDIO_KIND,
  FALLBACK_AUDIO_PLAYER,
  FALLBACK_AUDIO_TITLE,
  inspectFallbackAudio,
} from './fallback-audio';
import {
  customCaptureMatches,
  isLongformConnector,
  matchingCustomRule,
  readCustomLongform,
  validCustomRule,
  type CustomVideoRule,
} from './custom-video';
import { allowedCandidates } from './site-policy';
import { trustedContent } from './message-boundary';
import type { ScrobbleEvent } from '../types';

const rule = {
  origin: 'https://listening.example',
  path: '/episode',
  kind: FALLBACK_AUDIO_KIND,
  titleSelector: FALLBACK_AUDIO_TITLE,
  playerSelector: FALLBACK_AUDIO_PLAYER,
  writeRevision: 'cc99a000-1a00-4a00-ba00-1bee88289111',
} satisfies CustomVideoRule;
const url = rule.origin + rule.path;

function fixture(player: Record<string, unknown> = {}, page: Record<string, unknown> = {}) {
  const doc = {
    URL: url,
    hasFocus: () => true,
    hidden: false,
    ...page,
  } as unknown as Document;
  const element = {
    ownerDocument: doc,
    tagName: 'AUDIO',
    isConnected: true,
    controls: true,
    loop: false,
    autoplay: false,
    mediaKeys: null,
    srcObject: null,
    closest: () => null,
    checkVisibility: () => true,
    duration: 90,
    currentTime: 25,
    currentSrc: 'https://media.example/audio.ogg',
    readyState: 4,
    volume: 1,
    ...player,
  };
  if (!('querySelectorAll' in (page as object)))
    Object.assign(doc, {
      querySelectorAll: (selector: string) =>
        selector === 'h1' ? [{ textContent: 'One title' }] : [element],
    });
  return doc;
}

describe('explicit generic audio, local-only and last in priority', () => {
  it('requires a bounded exact page, one native control and a saved unchanged rule revision', () => {
    expect(validCustomRule(rule)).toBe(true);
    const state = readCustomLongform(fixture(), url, rule, 1000)!;
    expect(state).toMatchObject({
      connectorId: FALLBACK_AUDIO_ID,
      rawTitle: 'One title',
      position: 25,
      paused: false,
    });
    expect(isLongformConnector(state.connectorId)).toBe(true);
    expect(customCaptureMatches(state, rule, rule.writeRevision)).toBe(true);
    expect(customCaptureMatches(state, undefined, rule.writeRevision)).toBe(false);
    expect(customCaptureMatches(state, rule)).toBe(false);
    expect(
      customCaptureMatches(
        state,
        { ...rule, writeRevision: crypto.randomUUID() },
        rule.writeRevision,
      ),
    ).toBe(false);
    expect(customCaptureMatches(state, { ...rule, kind: 'audio' }, rule.writeRevision)).toBe(false);
    expect(
      customCaptureMatches({ ...state, connectorId: 'generic-reading', kind: 'novel' }, rule),
    ).toBe(true);
    expect(customCaptureMatches({ ...state, connectorId: 'custom-audio' }, rule)).toBe(false);
    expect(
      allowedCandidates(
        { state } as ScrobbleEvent,
        [{ id: 'webhook' }, { id: 'listenbrainz' }],
        [],
      ),
    ).toEqual([]);
    expect(
      readCustomLongform(fixture(), url, { ...rule, writeRevision: undefined }, 1000),
    ).toBeNull();
  });

  it('rejects catalog sites, locators that invent another target and unconsented/private routes', () => {
    expect(validCustomRule({ ...rule, origin: 'https://www.netflix.com' })).toBe(false);
    expect(validCustomRule({ ...rule, origin: 'https://www.youtube.com' })).toBe(false);
    expect(validCustomRule({ ...rule, playerSelector: 'audio' })).toBe(false);
    for (const path of ['/', '/episode/*', '/episode?x', '/episode#x']) {
      expect(validCustomRule({ ...rule, path })).toBe(false);
    }
    for (const other of [
      url + '?token=do-not-use',
      url + '#part',
      url + '/next',
      'https://other.example/episode',
    ]) {
      expect(matchingCustomRule(other, [rule])).toBeUndefined();
      expect(inspectFallbackAudio(rule.origin, rule.path, fixture({}, { URL: other }))).toBeNull();
    }
    const sender = { id: 'addon', url, frameId: 0, tab: { id: 1, url } };
    expect(trustedContent(sender, 'addon', url)).toBe(true);
    expect(
      trustedContent({ ...sender, tab: { ...sender.tab, incognito: true } }, 'addon', url),
    ).toBe(false);
    expect(trustedContent({ ...sender, frameId: 1 }, 'addon', url)).toBe(false);
  });

  it.each([
    { tagName: 'VIDEO' },
    { controls: false },
    { isConnected: false },
    { autoplay: true },
    { loop: true },
    { mediaKeys: {} },
    { srcObject: {} },
    { currentSrc: 'blob:https://listening.example/fake' },
    { currentSrc: 'https://u:p@listening.example/episode.ogg' },
    { checkVisibility: () => false },
    { duration: Infinity },
    { duration: 10 },
  ])('fails closed on unsupported audio evidence %j', (player) => {
    expect(inspectFallbackAudio(rule.origin, rule.path, fixture(player))).toBeNull();
  });

  it('refuses mixed/ambiguous media and reports background, seek or mute as inactive', () => {
    const ambiguous = fixture(
      {},
      { querySelectorAll: () => [{ textContent: 'One' }, { textContent: 'Two' }] },
    );
    expect(inspectFallbackAudio(rule.origin, rule.path, ambiguous)).toBeNull();
    for (const player of [{ seeking: true }, { muted: true }, { readyState: 2 }]) {
      expect(inspectFallbackAudio(rule.origin, rule.path, fixture(player))?.paused).toBe(true);
    }
    expect(
      inspectFallbackAudio(rule.origin, rule.path, fixture({}, { hasFocus: () => false }))?.paused,
    ).toBe(true);
  });
});
