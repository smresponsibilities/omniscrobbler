import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// WXT builds `options_ui` from the `manifest.*` meta tags in this file, so the tags are the
// source of truth for how the browser presents the options page (CS-111).
const html = readFileSync(new URL('./index.html', import.meta.url), 'utf8');

function meta(name: string): string | undefined {
  return new RegExp(`<meta\\s+name="${name.replace('.', '\\.')}"\\s+content="([^"]*)"`).exec(
    html,
  )?.[1];
}

describe('CS-111 options page presentation', () => {
  it('is declared as options_ui', () => {
    expect(meta('manifest.type')).toBe('options_ui');
  });

  it('opens in its own tab instead of the extensions-page dialog', () => {
    expect(meta('manifest.open_in_tab')).toBe('true');
  });
});
