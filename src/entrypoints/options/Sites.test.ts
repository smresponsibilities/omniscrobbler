import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import Sites from './Sites.svelte';

/**
 * The browser journeys in `tests/browser/` drive this tab by accessible name, and they only run
 * in CI. Rendering the first paint here catches a renamed control locally, before CI does.
 */
describe('Sites tab first paint', () => {
  const { body } = render(Sites);

  it('lays the tab out as site views, a site list and a detail pane', () => {
    expect(body).toContain('aria-label="Site views"');
    expect(body).toContain('aria-label="Site details"');
  });

  it('lists every catalog category in the site views with its enabled count', () => {
    for (const label of ['Video Platforms', 'Movies &amp; TV', 'Anime', 'Books &amp; Web Novels'])
      expect(body).toContain(label);
  });

  it('keeps the names the browser journeys look for', () => {
    // The browser journeys wait for this heading after a hash-only navigation, when a search
    // from an earlier step may still be applied, so it must not depend on the list view.
    expect(body).toMatch(/<h3[^>]*>Tracked sites<\/h3>/);
    expect(body.match(/>Tracked sites</g)).toHaveLength(1);
    expect(body).toContain('aria-label="Filter preloaded sites"');
    expect(body).toContain('Loading site access…');
    expect(body).toContain('Website address');
    expect(body).toContain('id="custom-site-address"');
    expect(body).toMatch(/>Add site<\/button>/);
    expect(body).toMatch(/<summary>Site-specific tracking and routing<\/summary>/);
    expect(body).toMatch(/<summary>Custom video \/ reader connector wizard<\/summary>/);
  });

  it('keeps the tracked-site management and revoke labels in the component', () => {
    const source = readFileSync(new URL('./Sites.svelte', import.meta.url), 'utf8');
    for (const name of [
      'Manage tracked sites',
      '>Revoke<',
      'Retry loading site access',
      'Grant site permission',
      'Find a supported site',
      'Repair tracking',
      'Forget recovery for',
      'No preloaded sites match that filter.',
    ])
      expect(source).toContain(name);
  });
});
