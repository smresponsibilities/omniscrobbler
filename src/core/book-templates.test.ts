import { describe, expect, it } from 'vitest';
import {
  BOOK_TEMPLATES,
  hasBookReader,
  isBookDocument,
  parseBookJsonLd,
  readBookMetadata,
} from './book-templates';

const BOOK_LD = JSON.stringify({
  '@context': 'https://schema.org',
  '@type': 'Book',
  name: 'The Quiet Kingdom',
  author: { '@type': 'Person', name: 'Ada Verne' },
  isbn: '9781234567897',
  datePublished: '2019-03-04',
});

describe('BOOK_TEMPLATES', () => {
  it('claims each known book site with at least one pattern', () => {
    expect(BOOK_TEMPLATES.length).toBeGreaterThanOrEqual(2);
    for (const template of BOOK_TEMPLATES) {
      expect(template.matches.length).toBeGreaterThan(0);
    }
  });

  it('lists no pattern twice across templates', () => {
    const seen = new Set<string>();
    const clashes: string[] = [];
    for (const template of BOOK_TEMPLATES) {
      for (const pattern of template.matches) {
        if (seen.has(pattern)) clashes.push(pattern);
        seen.add(pattern);
      }
    }
    expect(clashes).toEqual([]);
  });
});

describe('parseBookJsonLd', () => {
  it('reads the first Book node, flattening a @graph', () => {
    const graph = JSON.stringify({
      '@context': 'https://schema.org',
      '@graph': [{ '@type': 'WebSite', name: 'A Catalogue' }, JSON.parse(BOOK_LD)],
    });
    expect(parseBookJsonLd([graph])).toEqual({
      title: 'The Quiet Kingdom',
      author: 'Ada Verne',
      isbn: '9781234567897',
      year: 2019,
    });
  });

  it('accepts @type as an array', () => {
    const block = JSON.stringify({ '@type': ['Book', 'Product'], name: 'Two Types' });
    expect(parseBookJsonLd([block])?.title).toBe('Two Types');
  });

  it('skips an unparseable block and uses the next one', () => {
    expect(parseBookJsonLd(['{not json', BOOK_LD])?.title).toBe('The Quiet Kingdom');
  });

  it('returns null when no node is a Book', () => {
    const movie = JSON.stringify({ '@type': 'Movie', name: 'Something Else' });
    expect(parseBookJsonLd([movie])).toBeNull();
    expect(parseBookJsonLd([])).toBeNull();
  });

  it('ignores a Book node with no title rather than inventing one', () => {
    expect(parseBookJsonLd([JSON.stringify({ '@type': 'Book', isbn: '1' })])).toBeNull();
  });
});

describe('isBookDocument', () => {
  it('accepts schema.org Book JSON-LD', () => {
    expect(isBookDocument({ jsonLd: [BOOK_LD] })).toBe(true);
  });

  it('accepts either Open Graph book type', () => {
    expect(isBookDocument({ ogType: 'book' })).toBe(true);
    expect(isBookDocument({ ogType: 'books.book' })).toBe(true);
    expect(isBookDocument({ ogType: 'BOOK' })).toBe(true);
  });

  it('rejects a page that is not about a book', () => {
    expect(isBookDocument({ ogType: 'article', title: 'An Article' })).toBe(false);
    expect(isBookDocument({ jsonLd: [] })).toBe(false);
    expect(isBookDocument({ ogType: 'video.movie' })).toBe(false);
  });
});

describe('readBookMetadata', () => {
  it('prefers JSON-LD over Open Graph and the plain tags', () => {
    expect(
      readBookMetadata({
        jsonLd: [BOOK_LD],
        ogType: 'books.book',
        ogTitle: 'Open Graph Title',
        author: 'Meta Author',
        title: 'Document Title',
      }),
    ).toEqual({
      title: 'The Quiet Kingdom',
      author: 'Ada Verne',
      isbn: '9781234567897',
      year: 2019,
    });
  });

  it('falls back to Open Graph title with the meta author when there is no JSON-LD', () => {
    expect(
      readBookMetadata({
        ogType: 'books.book',
        ogTitle: 'A Book Page',
        author: 'Meta Author',
        title: 'A Book Page - Goodreads',
      }),
    ).toEqual({ title: 'A Book Page', author: 'Meta Author' });
  });

  it('leaves the site suffix on the title, because cleanup belongs to the resolver', () => {
    const meta = readBookMetadata({ ogType: 'book', title: 'Dune by Frank Herbert | Goodreads' });
    expect(meta?.title).toBe('Dune by Frank Herbert | Goodreads');
  });

  it('returns null without a book signal, even with a page title', () => {
    expect(readBookMetadata({ title: 'Some Page' })).toBeNull();
  });

  it('returns null when a book page exposes no usable title', () => {
    expect(readBookMetadata({ ogType: 'book' })).toBeNull();
    expect(readBookMetadata({ ogType: 'book', ogTitle: '   ', title: '' })).toBeNull();
  });
});

describe('catalog consumption boundary', () => {
  it('requires a nonempty explicit reader surface, not catalog metadata', () => {
    expect(hasBookReader({ querySelector: () => null })).toBe(false);
    expect(hasBookReader({ querySelector: () => ({ textContent: '  ' }) })).toBe(false);
    expect(hasBookReader({ querySelector: () => ({ textContent: 'Chapter text' }) })).toBe(true);
  });
});
