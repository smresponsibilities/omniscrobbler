import { afterEach, describe, expect, it, vi } from 'vitest';
import { FALLBACK_AUDIO_ID } from './fallback-audio';
import { listLongform, longformStep, routeLongform } from './longform';
import { listPdfObservations } from './pdf-page-evidence';
import {
  customRules,
  matchingCustomRule,
  readCustomLongform,
  customCaptureMatches,
} from './custom-video';
import type { MediaState } from '../types';

const stored = vi.hoisted(() => new Map<string, unknown>());
vi.mock('wxt/browser', async () => ({
  browser: { storage: (await import('../test/fake-storage')).fakeStorage(stored) },
}));
afterEach(() => {
  stored.clear();
  vi.unstubAllGlobals();
});

const base: MediaState = {
  connectorId: 'custom-podcast',
  kind: 'movie',
  url: 'https://example.com/episode/1',
  rawTitle: 'Episode',
  duration: 100,
  position: 0,
  progress: 0,
  paused: false,
  capturedAt: 1000,
};
describe('local long-form evidence', () => {
  it('rejects seeks and concurrent owners, and qualifies only 90% observed intervals', () => {
    let row = longformStep(undefined, base, 'one')!;
    row = longformStep(row, { ...base, position: 90, capturedAt: 11000 }, 'one')!;
    expect(row.intervals).toEqual([]);
    expect(row.qualified).toBe(false);
    expect(longformStep(row, { ...base, position: 100, capturedAt: 12000 }, 'two')).toBe(row);
    row = longformStep(undefined, base, 'one')!;
    for (let i = 1; i <= 9; i++)
      row = longformStep(row, { ...base, position: i * 10, capturedAt: 1000 + i * 10000 }, 'one')!;
    expect(row.qualified).toBe(true);
  });
  it('requires foreground dwell and article progress, not a scroll jump', () => {
    const article = {
      ...base,
      connectorId: 'custom-article',
      duration: undefined,
      position: undefined,
      progress: 1,
    };
    let row = longformStep(undefined, article, 'one')!;
    expect(row.qualified).toBe(false);
    for (let i = 1; i <= 6; i++)
      row = longformStep(row, { ...article, capturedAt: 1000 + i * 10000 }, 'one')!;
    expect(row.qualified).toBe(true);
    expect(row.dwellMs).toBe(60000);
  });
  it('cannot cross an article completion threshold through unobserved focus time', () => {
    const article = {
      ...base,
      connectorId: 'custom-article',
      duration: undefined,
      position: undefined,
      progress: 1,
    };
    let prior = longformStep(undefined, article, 'one')!;
    for (let tick = 1; tick <= 5; tick++)
      prior = longformStep(prior, { ...article, capturedAt: 1000 + tick * 10000 }, 'one')!;
    const after = { ...article, capturedAt: 61000 };
    expect(longformStep(prior, after, 'one')?.qualified).toBe(true);
    const resumed = longformStep(prior, after, 'one', 56000)!;
    expect(resumed).toMatchObject({
      id: prior.id,
      dwellMs: 50000,
      qualified: false,
      paused: false,
    });
    expect(longformStep(resumed, { ...after, capturedAt: 71000 }, 'one', 56000)).toMatchObject({
      dwellMs: 60000,
      qualified: true,
    });
  });

  it.each(['custom-podcast', 'custom-audiobook'] as const)(
    'keeps completed %s intervals but does not add the interval across native inactivity',
    (connectorId) => {
      const sample = { ...base, connectorId };
      const first = longformStep(undefined, sample, 'one')!;
      const prior = longformStep(first, { ...sample, position: 10, capturedAt: 11000 }, 'one')!;
      expect(prior.intervals).toEqual([[0, 10]]);
      const resumed = longformStep(
        prior,
        { ...sample, position: 20, capturedAt: 21000 },
        'one',
        11000,
      )!;
      expect(resumed).toMatchObject({ id: prior.id, intervals: [[0, 10]], position: 20 });
      expect(
        longformStep(resumed, { ...sample, position: 30, capturedAt: 31000 }, 'one', 11000)
          ?.intervals,
      ).toEqual([
        [0, 10],
        [20, 30],
      ]);
    },
  );

  it('records a pause without adopting an unfocused article position or crediting its time', () => {
    const article: MediaState = {
      ...base,
      connectorId: 'custom-article',
      duration: undefined,
      position: undefined,
      progress: 0.25,
    };
    const original = longformStep(undefined, article, 'one')!;
    const paused = longformStep(
      original,
      { ...article, progress: 0.98, capturedAt: 3000, paused: true },
      'one',
    )!;
    expect(paused).toMatchObject({ progress: 0.25, dwellMs: 0, paused: true });
    const resumed = longformStep(paused, { ...article, capturedAt: 12000 }, 'one')!;
    expect(resumed).toMatchObject({ progress: 0.25, dwellMs: 0, paused: false });
  });

  it.each([
    [base, listLongform],
    [
      {
        ...base,
        connectorId: 'custom-pdf',
        url: 'https://example.com/viewer',
        duration: 3,
        position: 2,
        progress: 2 / 3,
      },
      listPdfObservations,
    ],
  ] as const)(
    'checks consent again when a local write waited for its cross-tab lock',
    async (sample, list) => {
      let permitted = true;
      const run = vi.fn(async (_name: string, write: () => Promise<unknown>) => {
        permitted = false;
        await write();
      });
      vi.stubGlobal('navigator', { locks: { request: run } });
      expect(await routeLongform(sample, 'one', async () => permitted)).toBe(true);
      expect(run).toHaveBeenCalledOnce();
      expect(await list()).toEqual([]);
    },
  );

  it('keeps one fallback Journal record across worker/consent changes without crediting the gap', async () => {
    vi.stubGlobal('navigator', {
      locks: { request: async (_name: string, write: () => Promise<unknown>) => write() },
    });
    const first = { ...base, connectorId: FALLBACK_AUDIO_ID, capturedAt: 1000, position: 1 };
    const allowed = async () => true;
    expect(await routeLongform(first, 'document-one:old-consent', allowed)).toBe(true);
    await routeLongform(
      { ...first, capturedAt: 11000, position: 11 },
      'document-one:old-consent',
      allowed,
    );
    const [saved] = await listLongform();
    expect(saved).toMatchObject({ category: 'audio', intervals: [[1, 11]] });
    await routeLongform(
      { ...first, capturedAt: 21000, position: 21 },
      'document-one:old-consent',
      async () => false,
    );
    expect(await listLongform()).toEqual([saved]);
    await routeLongform(
      { ...first, capturedAt: 42000, position: 42 },
      'document-two:new-consent',
      allowed,
    );
    expect(await listLongform()).toEqual([
      {
        ...saved,
        owner: 'document-two:new-consent',
        updatedAt: 42000,
        position: 42,
        progress: 42 / first.duration!,
      },
    ]);
  });

  it('requires exact query-free source pages and consumes reserved IDs without permission', async () => {
    const rule = {
      origin: 'https://example.com',
      path: '/episode/1',
      titleSelector: 'h1',
      playerSelector: 'audio',
      kind: 'podcast' as const,
    };
    expect(customRules([rule])).toEqual([rule]);
    expect(matchingCustomRule(base.url + '/other', [rule])).toBeUndefined();
    expect(matchingCustomRule(base.url + '?token=secret', [rule])).toBeUndefined();
    expect(await routeLongform(base)).toBe(true);
    expect(await routeLongform(base, 'one', async () => false)).toBe(true);
  });
});

describe('explicit R3 page extraction', () => {
  const rule = {
    origin: 'https://example.com',
    path: '/episode/1',
    titleSelector: 'h1',
    playerSelector: 'audio',
    kind: 'audiobook' as const,
  };
  function fixture(
    muted = false,
    hidden = false,
    count = 1,
    player: Record<string, unknown> = {},
  ): Document {
    const audio = {
      tagName: 'AUDIO',
      duration: 100,
      currentTime: 50,
      paused: false,
      seeking: false,
      ended: false,
      muted,
      volume: 1,
      readyState: 4,
      isConnected: true,
      mediaKeys: null,
      currentSrc: 'https://example.com/fixture.wav',
      ...player,
    };
    return {
      hidden,
      hasFocus: () => true,
      querySelectorAll: (selector: string) =>
        selector === 'h1'
          ? [{ textContent: 'Part 1' }]
          : Array.from({ length: count }, () => audio),
    } as unknown as Document;
  }
  it('does not treat an article under a transparent or skipped ancestor as active reading', () => {
    const article = { ...rule, kind: 'article' as const, playerSelector: 'article' };
    const content = {
      textContent: 'Visible when shown. '.repeat(25),
      getBoundingClientRect: () => ({ width: 400, height: 600, top: 0, bottom: 600 }),
      checkVisibility: vi.fn().mockReturnValue(false),
      closest: () => null,
    };
    const doc = {
      hidden: false,
      hasFocus: () => true,
      defaultView: {
        innerHeight: 480,
        getComputedStyle: () => ({
          visibility: 'visible',
          display: 'block',
          opacity: '1',
          overflowY: 'visible',
        }),
      },
      querySelectorAll: (selector: string) =>
        selector === 'h1' ? [{ textContent: 'Article' }] : [content],
    } as unknown as Document;
    expect(readCustomLongform(doc, base.url, article, 1000)).toMatchObject({
      paused: true,
      progress: 0,
    });
    content.checkVisibility.mockReturnValue(true);
    expect(readCustomLongform(doc, base.url, article, 1001)).toMatchObject({
      paused: false,
      progress: 0.8,
    });
  });

  it('requires an explicitly selected exact page and a connected clear HTML audio source', () => {
    const audioRule = { ...rule, kind: 'audio' as const };
    const initial = readCustomLongform(fixture(), base.url, audioRule, 1000);
    expect(initial).toMatchObject({ connectorId: 'custom-audio', paused: false, progress: 0.5 });
    expect(customRules([audioRule])).toEqual([audioRule]);
    expect(() => customRules([{ ...audioRule, path: '/episode/*' }])).toThrow();
    expect(() => customRules([{ ...audioRule, path: '/' }])).toThrow();
    for (const url of [
      base.url + '#jump',
      base.url + '?token=fixture',
      base.url + '/extra',
      'http://example.com/episode/1',
    ]) {
      expect(readCustomLongform(fixture(), url, audioRule, 1000)).toBeNull();
    }
    for (const invalid of [
      { tagName: 'VIDEO' },
      { isConnected: false },
      { mediaKeys: {} },
      { currentSrc: 'blob:https://example.com/current' },
      { currentSrc: 'https://name:secret@example.com/audio' },
      { currentSrc: '' },
      { duration: Infinity },
    ]) {
      expect(
        readCustomLongform(fixture(false, false, 1, invalid), base.url, audioRule, 1000),
      ).toBeNull();
    }
    expect(readCustomLongform(fixture(true), base.url, audioRule, 1001)?.paused).toBe(true);
    expect(readCustomLongform(fixture(false, true), base.url, audioRule, 1001)?.paused).toBe(true);
    expect(customCaptureMatches(initial!, rule)).toBe(false);
    expect(customCaptureMatches(initial!)).toBe(false);
  });

  it('extracts only the selected finite audio and treats mute/hidden as paused', () => {
    const state = readCustomLongform(fixture(), base.url, rule, 1000);
    expect(state).toMatchObject({ connectorId: 'custom-audiobook', progress: 0.5, paused: false });
    expect(customCaptureMatches(state!, rule)).toBe(true);
    expect(customCaptureMatches(state!)).toBe(false);
    expect(readCustomLongform(fixture(true), base.url, rule, 1000)?.paused).toBe(true);
    expect(readCustomLongform(fixture(false, true), base.url, rule, 1000)?.paused).toBe(true);
    expect(readCustomLongform(fixture(false, false, 2), base.url, rule, 1000)).toBeNull();
  });
});
