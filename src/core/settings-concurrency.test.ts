import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('wxt/browser', async () => {
  const { fakeStorage } = await import('../test/fake-storage');
  return { browser: { storage: fakeStorage() } };
});

import { browser } from 'wxt/browser';
import { saveRule } from './rules-editor';
import { saveLogConfig } from './logger';
import { EMPTY_BLOCKLIST, saveBlocklist } from './blocklist';
import { DEFAULT_THRESHOLDS, getThresholds, saveThresholds } from './tracker';
import { saveLlmSettings } from './resolver/llm';
import { get } from './storage';

beforeEach(async () => {
  await browser.storage.local.clear();
  const locks = new Map<string, Promise<unknown>>();
  vi.stubGlobal('navigator', {
    locks: {
      request<T>(key: string, run: () => Promise<T>): Promise<T> {
        const next = (locks.get(key) ?? Promise.resolve()).then(run);
        locks.set(
          key,
          next.catch(() => {}),
        );
        return next;
      },
    },
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('concurrent settings writers', () => {
  it('preserves all five sibling fields and unrelated settings', async () => {
    await browser.storage.local.set({ settings: { unrelated: 'keep' } });
    const blocklist = { titles: ['Trailer'], sites: ['example.com'] };
    const thresholds = {
      videoThreshold: 0.75,
      minDurationSeconds: 60,
      readingThreshold: 0.9,
      readingDwellSeconds: 30,
    };
    const llm = { enabled: false, baseUrl: 'https://example.com/v1', model: 'fixture', apiKey: '' };
    await Promise.all([
      saveRule({ name: 'one', source: '1080p' }),
      saveLogConfig({ enabled: true }),
      saveBlocklist(EMPTY_BLOCKLIST, blocklist),
      saveThresholds(DEFAULT_THRESHOLDS, thresholds),
      saveLlmSettings(llm),
    ]);
    expect(await get('settings')).toMatchObject({
      unrelated: 'keep',
      cleanupRules: [{ name: 'one' }],
      logger: { enabled: true },
      blocklist,
      thresholds,
      llm: { enabled: llm.enabled, baseUrl: llm.baseUrl, model: llm.model },
    });
    expect((await get('settings'))?.llm).not.toHaveProperty('apiKey');
  });

  it('merges concurrent disjoint thresholds but never partially commits an overlapping draft', async () => {
    const original = { ...DEFAULT_THRESHOLDS, videoThreshold: 0.805 };
    await browser.storage.local.set({ settings: { thresholds: original, privacy: 'keep' } });
    const a = await getThresholds();
    const b = await getThresholds();
    await Promise.all([
      saveThresholds(a, { ...a, readingDwellSeconds: 120 }),
      saveThresholds(b, { ...b, minDurationSeconds: 90 }),
    ]);
    const afterBoth = { ...original, readingDwellSeconds: 120, minDurationSeconds: 90 };
    expect(await getThresholds()).toEqual(afterBoth);
    expect(
      await saveThresholds(b, { ...b, readingDwellSeconds: 80, videoThreshold: 0.75 }),
    ).toEqual({ status: 'conflict', thresholds: afterBoth });
    expect(await get('settings')).toEqual({ thresholds: afterBoth, privacy: 'keep' });
    await expect(saveThresholds(b, { ...b, readingDwellSeconds: 120 })).resolves.toEqual({
      status: 'saved',
      thresholds: afterBoth,
    });
  });

  it('refuses unvalidated values and does not use a realm-only fallback for a changed draft', async () => {
    const before = { thresholds: DEFAULT_THRESHOLDS, privacy: 'keep' };
    await browser.storage.local.set({ settings: before });
    await expect(
      saveThresholds(DEFAULT_THRESHOLDS, {
        ...DEFAULT_THRESHOLDS,
        readingDwellSeconds: Number.NaN,
      }),
    ).rejects.toThrow('Reading dwell');
    vi.stubGlobal('navigator', {});
    await expect(
      saveThresholds(DEFAULT_THRESHOLDS, { ...DEFAULT_THRESHOLDS, videoThreshold: 0.93 }),
    ).rejects.toThrow('Cross-tab locking');
    expect(await get('settings')).toEqual(before);
  });

  it('preserves simultaneous rule edits and partial logger updates', async () => {
    await Promise.all([
      saveRule({ name: 'one', source: '1080p' }),
      saveRule({ name: 'two', source: '720p' }),
      saveLogConfig({ enabled: true }),
      saveLogConfig({ logUrls: true }),
    ]);
    expect(await get('settings')).toMatchObject({
      cleanupRules: [{ name: 'one' }, { name: 'two' }],
      logger: { enabled: true, logUrls: true },
    });
  });
});
