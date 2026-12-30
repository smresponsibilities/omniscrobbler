import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * Every palette and mode pair must stay readable. The tokens live only in theme.css, so this
 * reads the stylesheet itself instead of duplicating the colours in a TypeScript table.
 */
const css = readFileSync(new URL('./theme.css', import.meta.url), 'utf8');

function tokens(selector: string): Record<string, string> {
  const start = css.indexOf(selector + ' {');
  if (start < 0) throw new Error('missing block: ' + selector);
  const body = css.slice(start, css.indexOf('}', start));
  const found: Record<string, string> = {};
  for (const [, name, value] of body.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6})\b/gi))
    found[name!] = value!;
  return found;
}

function luminance(hex: string): number {
  const channels = [1, 3, 5].map((index) => {
    const c = parseInt(hex.slice(index, index + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0]! + 0.7152 * channels[1]! + 0.0722 * channels[2]!;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

const PALETTES: Array<[string, string]> = [
  ['plum dark', ':root'],
  ['plum light', ":root[data-theme='light']"],
  ['aurora dark', ":root[data-palette='aurora']"],
  ['aurora light', ":root[data-palette='aurora'][data-theme='light']"],
  ['ember dark', ":root[data-palette='ember']"],
  ['ember light', ":root[data-palette='ember'][data-theme='light']"],
];

const PAIRS: Array<[string, string]> = [
  ['text', 'bg'],
  ['text', 'surface'],
  ['text', 'surface-2'],
  ['muted', 'bg'],
  ['muted', 'surface'],
  ['accent', 'surface'],
  ['accent-text', 'accent'],
  ['pill-ink', 'pill-bg'],
  ['danger', 'surface'],
  ['ok', 'surface'],
  ['warn', 'surface'],
];

describe('palette contrast', () => {
  for (const [name, selector] of PALETTES) {
    it(`keeps ${name} text at WCAG AA`, () => {
      const set = tokens(selector);
      for (const [fg, bg] of PAIRS) {
        expect(set[fg], `${name} --${fg}`).toBeDefined();
        expect(set[bg], `${name} --${bg}`).toBeDefined();
        expect(contrast(set[fg]!, set[bg]!), `${name}: --${fg} on --${bg}`).toBeGreaterThanOrEqual(
          4.5,
        );
      }
    });
  }

  it('gives the system light preference a light block for every palette', () => {
    for (const palette of ['aurora', 'ember'])
      expect(css).toContain(`:root[data-palette='${palette}']:not([data-theme='dark']) {`);
  });

  it('switches themes without a transition under reduced motion', () => {
    // A 0.01ms transition still leaves one frame where a button keeps the old theme's
    // background under the new theme's text colour, which fails contrast mid-switch.
    const reduced = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'));
    const block = reduced.slice(0, reduced.indexOf('}'));
    expect(block).toMatch(/transition:\s*none\s*!important/);
    expect(block).not.toMatch(/transition-duration/);
  });

  it('paints the glow and grain in the page instead of separately composited layers', () => {
    // Fixed backgrounds and blend modes put the canvas on its own GPU layers, and the
    // anti-aliased panel corners above them then vary by a colour step between identical
    // renders, which breaks byte-exact visual review (CS-119).
    expect(css).not.toMatch(/background-attachment:\s*fixed/);
    expect(css).not.toMatch(/mix-blend-mode/);
    const grain = css.slice(css.indexOf('body::before {'));
    expect(grain.slice(0, grain.indexOf('}'))).not.toMatch(/position:\s*fixed/);
  });

  it('turns the ambient glow and grain off under forced colours', () => {
    const forced = css.slice(css.lastIndexOf('@media (forced-colors: active)'));
    expect(forced).toMatch(/body::before\s*\{[^}]*display:\s*none/);
  });
});
