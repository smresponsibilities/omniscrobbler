import { readFileSync } from 'node:fs';
import { render } from 'svelte/server';
import { describe, expect, it, test } from 'vitest';
import History from './History.svelte';

const source = readFileSync(new URL('./History.svelte', import.meta.url), 'utf8');

describe('History first render', () => {
  test('announces a pending local read without presenting an empty library or zero count', () => {
    const { body } = render(History);

    expect(body).toMatch(/role="status"[^>]*>\s*Loading History/);
    expect(body).not.toContain('No scrobbles yet.');
    expect(body).not.toContain('0 entries');
    expect(body).not.toContain('0 total');
  });
});

describe('History page', () => {
  it('keeps the controls the browser journeys drive', () => {
    for (const text of [
      'No scrobbles yet.',
      'aria-label="Filter history by title"',
      'aria-label="Media type"',
      'aria-label="Filter history by source"',
      'Continue watching and reading',
      'Delete all…',
      '>Prev<',
    ])
      expect(source).toContain(text);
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
