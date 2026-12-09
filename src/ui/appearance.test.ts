import { describe, expect, it } from 'vitest';
import { parseHTML } from 'linkedom';
import { applyTheme, themeMode } from './appearance';

describe('extension appearance', () => {
  it('keeps system appearance as the safe default', () => {
    for (const input of [undefined, null, {}, { themeMode: 'invalid' }]) {
      expect(themeMode(input)).toBe('system');
    }
  });

  it('applies both explicit palettes and restores the system override', () => {
    const { document } = parseHTML('<html></html>');
    const root = document.documentElement as unknown as HTMLElement;
    applyTheme(root, themeMode({ themeMode: 'light' }));
    expect(root.getAttribute('data-theme')).toBe('light');
    applyTheme(root, 'dark');
    expect(root.getAttribute('data-theme')).toBe('dark');
    applyTheme(root, 'system');
    expect(root.hasAttribute('data-theme')).toBe(false);
  });
});
