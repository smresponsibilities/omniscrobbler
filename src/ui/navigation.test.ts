import { describe, expect, it } from 'vitest';
import { DEFAULT_TAB, OPTIONS_TABS, hashForTab, tabFromHash } from './navigation';

describe('OPTIONS_TABS', () => {
  it('lists unique tab ids with non-empty labels', () => {
    const ids = OPTIONS_TABS.map((tab) => tab.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain(DEFAULT_TAB);
    for (const tab of OPTIONS_TABS) expect(tab.label.length).toBeGreaterThan(0);
  });

  it('starts on the default tab', () => {
    expect(OPTIONS_TABS.find((tab) => tab.id === DEFAULT_TAB)).toBe(OPTIONS_TABS[0]);
  });
});

describe('tabFromHash', () => {
  it('resolves a known tab id', () => {
    expect(tabFromHash('#history')).toBe('history');
    expect(tabFromHash('#stats')).toBe('stats');
  });

  it('accepts a bare id and trailing slashes', () => {
    expect(tabFromHash('history')).toBe('history');
    expect(tabFromHash('#history/')).toBe('history');
  });

  it('falls back to the default tab for empty or unknown hashes', () => {
    expect(tabFromHash('')).toBe(DEFAULT_TAB);
    expect(tabFromHash('#')).toBe(DEFAULT_TAB);
    expect(tabFromHash('#science-fiction')).toBe(DEFAULT_TAB);
  });
});

describe('hashForTab', () => {
  it('round-trips every tab through the hash', () => {
    for (const tab of OPTIONS_TABS) {
      expect(tabFromHash(hashForTab(tab.id))).toBe(tab.id);
    }
  });
});
