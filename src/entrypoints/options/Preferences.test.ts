import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import Preferences from './Preferences.svelte';

describe('Preferences palette picker', () => {
  const { body } = render(Preferences);

  it('offers the three palettes as one labelled radio group', () => {
    expect(body).toMatch(/role="radiogroup"[^>]*aria-label="Colour palette"/);
    for (const value of ['plum', 'aurora', 'ember'])
      expect(body).toMatch(new RegExp(`type="radio"[^>]*value="${value}"`));
    for (const name of ['Midnight Plum', 'Aurora Graphite', 'Ember Ink'])
      expect(body).toContain(name);
  });

  it('offers web artwork as an opt-in that names its destinations', () => {
    expect(body).toMatch(/type="checkbox"[^>]*name="web-artwork"/);
    expect(body).toContain('Show video thumbnails and site icons');
    expect(body).toContain('i.ytimg.com');
  });

  it('keeps the theme select the browser journeys use', () => {
    expect(body).toContain('Extension theme');
  });
});
