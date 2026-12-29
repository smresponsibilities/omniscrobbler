import { beforeEach, describe, expect, it, vi } from 'vitest';
import { browser } from 'wxt/browser';
import { withStorageLock } from './storage';

const { localStore, sessionStore } = vi.hoisted(() => ({
  localStore: new Map<string, unknown>(),
  sessionStore: new Map<string, unknown>(),
}));

vi.mock('wxt/browser', async () => ({
  browser: {
    storage: (await import('../test/fake-storage')).fakeStorage(localStore, {
      session: sessionStore,
    }),
  },
}));

import {
  clearLogs,
  exportLogs,
  getLogConfig,
  getLogs,
  logDecision,
  MAX_LOG_ENTRIES,
  saveLogConfig,
} from './logger';

beforeEach(() => {
  localStore.clear();
  sessionStore.clear();
});

describe('CS-080: logger with levels', () => {
  it('defaults to logging off and zero urls', async () => {
    const config = await getLogConfig();
    expect(config.enabled).toBe(false);
    expect(config.logUrls).toBe(false);
    expect(config.level).toBe('info');
  });

  it('writes nothing when logging is off', async () => {
    await logDecision({
      level: 'info',
      tag: 'connector',
      message: 'Evaluated connector',
      details: { connectorId: 'generic-video' },
      url: 'https://example.com/watch',
    });

    const entries = await getLogs();
    expect(entries).toEqual([]);
    expect(sessionStore.size).toBe(0);
  });

  it('records decisions in session storage when logging is enabled', async () => {
    await saveLogConfig({ enabled: true, level: 'debug', logUrls: false });

    await logDecision({
      level: 'debug',
      tag: 'connector',
      message: 'Matched netflix connector',
      details: { title: 'Show A' },
      url: 'https://netflix.com/watch/12345',
    });

    const entries = await getLogs();
    expect(entries).toHaveLength(1);
    const first = entries[0]!;
    expect(first.message).toBe('Matched netflix connector');
    expect(first.tag).toBe('connector');
    expect(first.level).toBe('debug');
    // URL omitted when logUrls is false
    expect(first.url).toBeUndefined();
    expect(first.timestamp).toBeGreaterThan(0);
  });

  it('includes URL only when logUrls is explicitly true', async () => {
    await saveLogConfig({ enabled: true, level: 'debug', logUrls: true });

    await logDecision({
      level: 'info',
      tag: 'connector',
      message: 'Matched netflix connector',
      url: 'https://netflix.com/watch/12345',
    });

    const entries = await getLogs();
    expect(entries).toHaveLength(1);
    expect(entries[0]?.url).toBe('https://netflix.com/watch/12345');
  });

  it('filters out entries below configured log level', async () => {
    await saveLogConfig({ enabled: true, level: 'warn', logUrls: false });

    await logDecision({ level: 'debug', tag: 'connector', message: 'debug msg' });
    await logDecision({ level: 'info', tag: 'connector', message: 'info msg' });
    await logDecision({ level: 'warn', tag: 'connector', message: 'warn msg' });
    await logDecision({ level: 'error', tag: 'connector', message: 'error msg' });

    const entries = await getLogs();
    expect(entries.map((e) => e.message)).toEqual(['warn msg', 'error msg']);
  });

  it('bounds log buffer by MAX_LOG_ENTRIES ring buffer', async () => {
    await saveLogConfig({ enabled: true, level: 'debug', logUrls: false });

    for (let i = 0; i < MAX_LOG_ENTRIES + 10; i++) {
      await logDecision({ level: 'info', tag: 'test', message: `msg ${i}` });
    }

    const entries = await getLogs();
    expect(entries.length).toBe(MAX_LOG_ENTRIES);
    // Oldest 10 dropped; starts from msg 10
    expect(entries[0]?.message).toBe('msg 10');
    expect(entries[entries.length - 1]?.message).toBe(`msg ${MAX_LOG_ENTRIES + 9}`);
  });

  it('exports formatted JSON string for bug reports', async () => {
    await saveLogConfig({ enabled: true, level: 'info', logUrls: false });
    await logDecision({ level: 'info', tag: 'connector', message: 'test export' });

    const exported = await exportLogs();
    const parsed = JSON.parse(exported);
    expect(parsed.config.enabled).toBe(true);
    expect(parsed.entries).toHaveLength(1);
    expect(parsed.entries[0].message).toBe('test export');
  });

  it('clears logs from session storage', async () => {
    await saveLogConfig({ enabled: true, level: 'info', logUrls: false });
    await logDecision({ level: 'info', tag: 'connector', message: 'will clear' });
    expect((await getLogs()).length).toBe(1);

    await clearLogs();
    expect((await getLogs()).length).toBe(0);
  });
});

describe('DEF-017 diagnostic privacy and concurrency', () => {
  it('removes credentials, query parameters and fragments even with URL logging enabled', async () => {
    await saveLogConfig({ enabled: true, level: 'debug', logUrls: true });
    await logDecision({
      level: 'info',
      tag: 'fixture',
      message: 'Read',
      url: 'https://user:password@example.com/watch?token=secret#private',
    });
    expect((await getLogs())[0]?.url).toBe('https://example.com/watch');
    const exported = await exportLogs();
    expect(exported).not.toMatch(/password|token=|secret|#private/);
  });

  it('preserves all concurrent appends within the ring buffer cap', async () => {
    await saveLogConfig({ enabled: true, level: 'info' });
    await Promise.all(
      Array.from({ length: 50 }, (_, i) =>
        logDecision({ level: 'info', tag: 'fixture', message: String(i) }),
      ),
    );
    const entries = await getLogs();
    expect(entries).toHaveLength(50);
    expect(new Set(entries.map((entry) => entry.message)).size).toBe(50);
  });
});

describe('debug URL withdrawal', () => {
  const key = 'logger:entries';
  const path = 'https://example.com/private-page';
  const observation = {
    level: 'warn' as const,
    tag: 'synthetic',
    message: 'Diagnostic ' + path + '?query=private#hidden',
    url: path + '?query=private#hidden',
  };

  it('removes previous raw URL paths and does not bring them back after new opt-in', async () => {
    await saveLogConfig({ enabled: true, logUrls: true });
    await logDecision(observation);
    expect(JSON.stringify(sessionStore.get(key))).toContain(path);
    await saveLogConfig({ logUrls: false });
    expect(JSON.stringify(sessionStore.get(key))).not.toContain(path);
    await saveLogConfig({ logUrls: true });
    const data = JSON.parse(await exportLogs());
    expect(data.config.logUrls).toBe(true);
    expect(data.entries).toHaveLength(1);
    expect(JSON.stringify(data.entries)).not.toContain(path);
    await logDecision(observation);
    expect((await getLogs())[1]?.url).toBe(path);
  });

  it('serializes an already queued append, withdrawal and concurrent export', async () => {
    await saveLogConfig({ enabled: true, logUrls: true });
    let release = () => {};
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    let ready!: () => void;
    const entered = new Promise<void>((resolve) => {
      ready = resolve;
    });
    const held = withStorageLock(key, () => {
      ready();
      return blocked;
    });
    await entered;
    const earlier = logDecision(observation);
    const remove = saveLogConfig({ logUrls: false });
    const later = logDecision({ ...observation, message: 'Later ' + observation.url });
    const exportFile = exportLogs();
    release();
    const [, , , , raw] = await Promise.all([held, earlier, remove, later, exportFile]);
    const data = JSON.parse(raw);
    expect(data.config.logUrls).toBe(false);
    expect(data.entries.map((row: { message: string }) => row.message)).toEqual([
      'Diagnostic [URL]',
      'Later [URL]',
    ]);
    expect(JSON.stringify(sessionStore.get(key))).not.toContain(path);
  });

  it('keeps opt-out effective when physical redaction fails and blocks re-opt-in until scrub', async () => {
    await saveLogConfig({ enabled: true, logUrls: true });
    await logDecision(observation);
    const fail = vi.spyOn(browser.storage.session, 'set').mockRejectedValue(new Error('quota'));
    try {
      await expect(saveLogConfig({ enabled: false })).rejects.toThrow('quota');
      expect(await getLogConfig()).toMatchObject({ enabled: false, logUrls: false });
      expect(await exportLogs()).not.toContain(path);
      await expect(saveLogConfig({ enabled: true, logUrls: true })).rejects.toThrow('quota');
      expect(await getLogConfig()).toMatchObject({ enabled: false, logUrls: false });
    } finally {
      fail.mockRestore();
    }
    await saveLogConfig({ enabled: true });
    expect(await getLogConfig()).toMatchObject({ enabled: true, logUrls: false });
    expect(JSON.stringify(sessionStore.get(key))).not.toContain(path);
  });

  it('clears a legacy URL preference on disable and never restores it on simple enable', async () => {
    await browser.storage.local.set({ settings: { logger: { enabled: false, logUrls: true } } });
    sessionStore.set(key, [{ ...observation, timestamp: 42 }]);
    expect(await getLogConfig()).toMatchObject({ enabled: false, logUrls: false });
    await saveLogConfig({ enabled: true });
    expect(await getLogConfig()).toMatchObject({ enabled: true, logUrls: false });
    expect(JSON.stringify(sessionStore.get(key))).not.toContain(path);
  });
});
