import { browser } from 'wxt/browser';

export type ThemeMode = 'system' | 'light' | 'dark';

/** Midnight Plum is the CS-089 identity and the default; the others are opt-in. */
export type ColorPalette = 'plum' | 'aurora' | 'ember';

export function themeMode(settings: unknown): ThemeMode {
  if (settings && typeof settings === 'object' && 'themeMode' in settings) {
    if (settings.themeMode === 'light' || settings.themeMode === 'dark') return settings.themeMode;
  }
  return 'system';
}

export function applyTheme(root: HTMLElement, mode: ThemeMode): void {
  if (mode === 'system') root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', mode);
}

export function colorPalette(settings: unknown): ColorPalette {
  if (settings && typeof settings === 'object' && 'colorPalette' in settings) {
    if (settings.colorPalette === 'aurora' || settings.colorPalette === 'ember')
      return settings.colorPalette;
  }
  return 'plum';
}

export function applyPalette(root: HTMLElement, palette: ColorPalette): void {
  if (palette === 'plum') root.removeAttribute('data-palette');
  else root.setAttribute('data-palette', palette);
}

export function applyAppearance(root: HTMLElement, settings: unknown): void {
  applyTheme(root, themeMode(settings));
  applyPalette(root, colorPalette(settings));
}

/** Subscribe before reading so an older asynchronous read cannot override a new preference. */
export function watchTheme(root: HTMLElement): () => void {
  let changed = false;
  let disposed = false;
  const listener: Parameters<typeof browser.storage.onChanged.addListener>[0] = (changes, area) => {
    if (area !== 'local' || !changes.settings) return;
    changed = true;
    applyAppearance(root, changes.settings.newValue);
  };
  browser.storage.onChanged.addListener(listener);
  void browser.storage.local.get('settings').then(
    (result) => {
      if (!changed && !disposed) applyAppearance(root, result.settings);
    },
    () => {},
  );
  return () => {
    disposed = true;
    browser.storage.onChanged.removeListener(listener);
  };
}
