import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import SiteArt from './SiteArt.svelte';
import MediaThumb from './MediaThumb.svelte';
import Glyph from './Glyph.svelte';

describe('SiteArt', () => {
  it('draws the bundled YouTube mark without any network image', () => {
    const { body } = render(SiteArt, { props: { host: 'www.youtube.com', web: true } });
    expect(body).toContain('data-brand="youtube"');
    expect(body).not.toContain('<img');
  });

  it('loads the site favicon only when web artwork is on', () => {
    const off = render(SiteArt, { props: { host: 'mangadex.org', glyph: 'manga' } }).body;
    expect(off).not.toContain('<img');
    expect(off).toContain('data-glyph="manga"');

    const on = render(SiteArt, { props: { host: 'mangadex.org', glyph: 'manga', web: true } }).body;
    expect(on).toMatch(/<img[^>]*src="https:\/\/mangadex.org\/favicon.ico"/);
    expect(on).toContain('referrerpolicy="no-referrer"');
  });

  it('is decorative', () => {
    expect(render(SiteArt, { props: { host: 'www.netflix.com' } }).body).toContain(
      'aria-hidden="true"',
    );
  });
});

describe('MediaThumb', () => {
  const url = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';

  it('never loads a YouTube thumbnail while web artwork is off', () => {
    const { body } = render(MediaThumb, { props: { url, kind: 'movie', title: 'A video' } });
    expect(body).not.toContain('i.ytimg.com');
    expect(body).toContain('data-brand="youtube"');
  });

  it('shows the video still once web artwork is on', () => {
    const { body } = render(MediaThumb, {
      props: { url, kind: 'movie', title: 'A video', web: true },
    });
    expect(body).toMatch(/<img[^>]*src="https:\/\/i.ytimg.com\/vi\/dQw4w9WgXcQ\/mqdefault.jpg"/);
  });

  it('draws progress for unfinished items', () => {
    const { body } = render(MediaThumb, {
      props: { url, kind: 'movie', title: 'A video', progress: 0.25 },
    });
    expect(body).toContain('width: 25%');
  });
});

describe('Glyph', () => {
  it('renders every named glyph as plain SVG paths', () => {
    for (const name of ['video', 'movie', 'show', 'anime', 'manga', 'webtoon', 'novel'] as const) {
      const { body } = render(Glyph, { props: { name } });
      expect(body).toContain(`data-glyph="${name}"`);
      expect(body).toMatch(/<path[^>]* d="M/);
    }
  });
});
