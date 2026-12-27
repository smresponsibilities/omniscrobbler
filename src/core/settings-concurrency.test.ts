import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('wxt/browser', async () => {
  const { fakeStorage } = await import('../test/fake-storage');
  return { browser: { storage: fakeStorage() } };
});

import { browser } from 'wxt/browser';
import { saveRule } from './rules-editor';
import { saveLogConfig } from './logger';
import { EMPTY_BLOCKLIST, saveBlocklist } from './blocklist';
import { saveThresholds } from './tracker';
import { saveLlmSettings } from './resolver/llm';
import { get } from './storage';

beforeEach(async () => browser.storage.local.clear());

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
      saveThresholds(thresholds),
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
