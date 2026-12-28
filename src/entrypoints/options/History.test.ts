import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import History from './History.svelte';

const source = readFileSync(new URL('./History.svelte', import.meta.url), 'utf8');

describe('History page', () => {
  const { body } = render(History);

  it('keeps the controls the browser journeys drive', () => {
    expect(body).toContain('No scrobbles yet.');
    expect(body).toContain('aria-label="Filter history by title"');
    expect(body).toContain('aria-label="Media type"');
    expect(body).toContain('aria-label="Filter history by source"');
    expect(source).toContain('Continue watching and reading');
    expect(source).toContain('Delete all…');
    expect(source).toContain('>Prev<');
  });

  it('asks before loading remote artwork and names both destinations', () => {
    expect(source).toContain('i.ytimg.com');
    expect(source).toMatch(/each site's own\s+address/);
    expect(source).toContain('Show thumbnails');
    expect(source).toContain('Not now');
  });

  it('draws site art instead of plain colour squares', () => {
    expect(source).toContain('<MediaThumb');
    expect(source).not.toContain('hy-thumb');
  });
});
