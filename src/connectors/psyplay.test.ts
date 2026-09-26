// Fixture-based tests for the PsyPlay connector (CS-051).
// PsyPlay is a WordPress theme for streaming sites that exposes
// movie/show metadata via global JS objects, meta tags, and data attributes.
import { describe, expect, it } from 'vitest';
import { parseHTML } from 'linkedom';
import { psyplay, readPsyPlayState } from './psyplay';
import { parseChapterFromText } from '../core/cms-templates';

describe('psyplay connector', () => {
  it('declares itself with id "psyplay" and kind "movie"', () => {
    expect(psyplay.id).toBe('psyplay');
    expect(psyplay.kind).toBe('movie');
  });

  it('has a read function', () => {
    expect(typeof psyplay.read).toBe('function');
  });
});

describe('readPsyPlayState', () => {
  it('reads movie title from a PsyPlay-style page', () => {
    const html = `
      <html>
        <head>
          <title>Movie Title (2026)</title>
          <meta property="og:title" content="Movie Title">
          <script type="application/ld+json">{"name": "Movie Title", "@type": "Movie"}</script>
        </head>
        <body>
          <h1 class="entry-title">Movie Title</h1>
          <div class="data-movie" data-movie-id="123"></div>
        </body>
      </html>
    `;
    const { document } = parseHTML(html);
    const doc = {
      get title() {
        return document.title;
      },
      querySelector: (selector: string) => document.querySelector(selector),
      querySelectorAll: (selector: string) => document.querySelectorAll(selector),
    };

    const state = readPsyPlayState(doc, 'https://example.com/movie-title/', 1000);
    expect(state).toBeDefined();
    expect(state?.kind).toBe('movie');
    expect(state?.rawTitle).toBe('Movie Title');
  });

  it('reads series title from a PsyPlay TV show page', () => {
    const html = `
      <html>
        <head>
          <title>TV Show Name - Season 2 Episode 3</title>
          <meta property="og:title" content="TV Show Name - Season 2 Episode 3">
        </head>
        <body>
          <h1 class="entry-title">TV Show Name</h1>
          <div class="data-movie" data-movie-id="456"></div>
        </body>
      </html>
    `;
    const { document } = parseHTML(html);
    const doc = {
      get title() {
        return document.title;
      },
      querySelector: (selector: string) => document.querySelector(selector),
      querySelectorAll: (selector: string) => document.querySelectorAll(selector),
    };

    const state = readPsyPlayState(doc, 'https://example.com/tv-show/', 1000);
    expect(state).toBeDefined();
    expect(state?.kind).toBe('movie'); // kind determined from JSON-LD or default, not title parsing
    expect(state?.rawTitle).toBe('TV Show Name - Season 2 Episode 3');
  });

  it('returns null when no title is found', () => {
    const html = '<html><head><title></title></head><body></body></html>';
    const { document } = parseHTML(html);
    const doc = {
      get title() {
        return document.title;
      },
      querySelector: (selector: string) => document.querySelector(selector),
      querySelectorAll: (selector: string) => document.querySelectorAll(selector),
    };

    const state = readPsyPlayState(doc, 'https://example.com/', 1000);
    expect(state).toBeNull();
  });
});

describe('parseChapterFromText (shared with CMS templates)', () => {
  it.each([
    ['Chapter 15', 15],
    ['Ch.12.5', 12.5],
    ['ch 5', 5],
    ['Chapter 100', 100],
    ['No chapter here', null],
    ['', null],
  ])('%s -> %s', (text, expected) => {
    expect(parseChapterFromText(text)).toBe(expected);
  });
});
