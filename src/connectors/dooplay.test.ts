// Fixture-based tests for the DooPlay connector (CS-051).
// DooPlay is a WordPress theme for streaming sites that exposes
// movie/show metadata via global JS objects, meta tags, and data attributes.
import { describe, expect, it } from 'vitest';
import { parseHTML } from 'linkedom';
import { dooplay, readDooPlayState } from './dooplay';
import { parseChapterFromText, extractChapterFromUrl } from '../core/cms-templates';

describe('dooplay connector', () => {
  it('declares itself with id "dooplay" and kind "movie"', () => {
    expect(dooplay.id).toBe('dooplay');
    expect(dooplay.kind).toBe('movie');
  });

  it('has a read function', () => {
    expect(typeof dooplay.read).toBe('function');
  });
});

describe('readDooPlayState', () => {
  it('reads movie title from a DooPlay-style page', () => {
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

    const state = readDooPlayState(doc, 'https://example.com/movie-title/', 1000);
    expect(state).toBeDefined();
    expect(state?.kind).toBe('movie');
    expect(state?.rawTitle).toBe('Movie Title');
  });

  it('reads series title from a DooPlay TV show page', () => {
    const html = `
      <html>
        <head>
          <title>TV Show Name - Season 1 Episode 5</title>
          <meta property="og:title" content="TV Show Name - Season 1 Episode 5">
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

    const state = readDooPlayState(doc, 'https://example.com/tv-show/', 1000);
    expect(state).toBeDefined();
    expect(state?.kind).toBe('movie'); // kind determined from JSON-LD or default, not title parsing
    expect(state?.rawTitle).toBe('TV Show Name - Season 1 Episode 5');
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

    const state = readDooPlayState(doc, 'https://example.com/', 1000);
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

describe('extractChapterFromUrl (shared with CMS templates)', () => {
  it.each([
    ['https://example.com/chapter/15/', 15],
    ['https://example.com/chapter/12.5/', 12.5],
    ['https://example.com/chapter-10/', 10],
    ['https://example.com/5-chapter/', 5],
    ['https://example.com/something/else/', null],
  ])('%s -> %s', (url, expected) => {
    expect(extractChapterFromUrl(url)).toBe(expected);
  });
});
