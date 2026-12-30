import { describe, expect, it } from 'vitest';
import { parseHTML } from 'linkedom';
import { applyAppearance, applyPalette, applyTheme, colorPalette, themeMode } from './appearance';

function root(): HTMLElement {
  const { document } = parseHTML('<html></html>');
  return document.documentElement as unknown as HTMLElement;
}

describe('extension appearance', () => {
  it('keeps system appearance as the safe default', () => {
    for (const input of [undefined, null, {}, { themeMode: 'invalid' }]) {
      expect(themeMode(input)).toBe('system');
    }
  });

  it('applies both explicit palettes and restores the system override', () => {
    const element = root();
    applyTheme(element, themeMode({ themeMode: 'light' }));
    expect(element.getAttribute('data-theme')).toBe('light');
    applyTheme(element, 'dark');
    expect(element.getAttribute('data-theme')).toBe('dark');
    applyTheme(element, 'system');
    expect(element.hasAttribute('data-theme')).toBe(false);
  });
});

describe('colour palette', () => {
  it('falls back to Midnight Plum for a missing or unknown palette', () => {
    for (const input of [undefined, null, {}, { colorPalette: 'neon' }, { colorPalette: 3 }])
      expect(colorPalette(input)).toBe('plum');
  });

  it('accepts the two alternative palettes', () => {
    expect(colorPalette({ colorPalette: 'aurora' })).toBe('aurora');
    expect(colorPalette({ colorPalette: 'ember' })).toBe('ember');
  });

  it('marks the root only for a non-default palette', () => {
    const element = root();
    applyPalette(element, 'ember');
    expect(element.getAttribute('data-palette')).toBe('ember');
    applyPalette(element, 'plum');
    expect(element.hasAttribute('data-palette')).toBe(false);
  });

  it('applies mode and palette together from stored settings', () => {
    const element = root();
    applyAppearance(element, { themeMode: 'light', colorPalette: 'aurora' });
    expect(element.getAttribute('data-theme')).toBe('light');
    expect(element.getAttribute('data-palette')).toBe('aurora');
    applyAppearance(element, undefined);
    expect(element.hasAttribute('data-theme')).toBe(false);
    expect(element.hasAttribute('data-palette')).toBe(false);
  });
});
