import { describe, expect, it } from 'vitest';
import { DEFAULT_TAB, OPTIONS_TABS, hashForTab, tabFromHash } from './navigation';

describe('OPTIONS_TABS', () => {
  it('is exactly the eight consolidated sections in order', () => {
    expect(OPTIONS_TABS.map((tab) => tab.id)).toEqual([
      'sites',
      'history',
      'library',
      'learning',
      'journal',
      'stats',
      'accounts',
      'preferences',
    ]);
    expect(OPTIONS_TABS.map((tab) => tab.label)).toEqual([
      'Sites',
      'History',
      'Library',
      'Learning',
      'Journal',
      'Stats',
      'Accounts',
      'Preferences',
    ]);
  });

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
    expect(tabFromHash('#accounts')).toBe('accounts');
    expect(tabFromHash('#preferences')).toBe('preferences');
  });

  it('maps legacy rules, ai and backup hashes to preferences so old links keep working', () => {
    expect(tabFromHash('#rules')).toBe('preferences');
    expect(tabFromHash('#ai')).toBe('preferences');
    expect(tabFromHash('#backup')).toBe('preferences');
    expect(tabFromHash('rules/')).toBe('preferences');
  });

  it('accepts a bare id and trailing slashes', () => {
    expect(tabFromHash('sites')).toBe('sites');
    expect(tabFromHash('#sites/')).toBe('sites');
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
