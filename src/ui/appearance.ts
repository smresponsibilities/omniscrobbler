import { browser } from 'wxt/browser';

export type ThemeMode = 'system' | 'light' | 'dark';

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

/** Subscribe before reading so an older asynchronous read cannot override a new preference. */
export function watchTheme(root: HTMLElement): () => void {
  let changed = false;
  let disposed = false;
  const listener: Parameters<typeof browser.storage.onChanged.addListener>[0] = (changes, area) => {
    if (area !== 'local' || !changes.settings) return;
    changed = true;
    applyTheme(root, themeMode(changes.settings.newValue));
  };
  browser.storage.onChanged.addListener(listener);
  void browser.storage.local.get('settings').then(
    (result) => {
      if (!changed && !disposed) applyTheme(root, themeMode(result.settings));
    },
    () => {},
  );
  return () => {
    disposed = true;
    browser.storage.onChanged.removeListener(listener);
  };
}
