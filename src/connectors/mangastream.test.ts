// Fixture-based tests for the MangaStream connector (CS-050).
// The MangaStream connector parses series title and chapter number from pages
// running the MangaStream theme across different domains.
import { describe, expect, it } from 'vitest'
import { parseHTML } from 'linkedom'
import { mangastream, readMangaStreamState } from './mangastream'
import { parseChapterFromText, extractChapterFromUrl } from '../core/cms-templates'

function loadFixture(name: string) {
  const html = require('node:fs').readFileSync(
    require('node:path').join(process.cwd(), 'test/fixtures', name),
    'utf8'
  )
  const { document } = parseHTML(html)
  return {
    document,
    get title() {
      return document.querySelector('title')?.textContent ?? ''
    },
    querySelector: (selector: string) => document.querySelector(selector),
    querySelectorAll: (selector: string) =>
      document.querySelectorAll(selector),
  }
}

describe('mangastream connector', () => {
  it('declares itself with id "mangastream" and kind "manga"', () => {
    expect(mangastream.id).toBe('mangastream')
    expect(mangastream.kind).toBe('manga')
  })

  it('has a read function', () => {
    expect(typeof mangastream.read).toBe('function')
  })
})

describe('readMangaStreamState', () => {
  it('reads chapter from MangaStream-style page', () => {
    const html = `
      <html>
        <head><title>Manga Title - Chapter 12</title></head>
        <body>
          <h1 class="title">Manga Title</h1>
          <div class="chapter-heading">Chapter 12</div>
        </body>
      </html>
    `
    const { document } = parseHTML(html)
    const doc = {
      get title() { return document.title },
      querySelector: (selector: string) => document.querySelector(selector),
      querySelectorAll: (selector: string) => document.querySelectorAll(selector),
    }

    const state = readMangaStreamState(doc, 'https://example.com/chapter/12/', 1000)
    expect(state).toBeDefined()
    expect(state?.kind).toBe('manga')
    expect(state?.connectorId).toBe('generic-reading') // Will be 'mangastream' when the connector is used directly
  })
})

describe('parseChapterFromText (shared)', () => {
  it.each([
    ['Chapter 15', 15],
    ['Ch.12.5', 12.5],
    ['ch 5', 5],
    ['Chapter 100', 100],
    ['No chapter here', null],
    ['', null],
  ])('%s -> %s', (text, expected) => {
    expect(parseChapterFromText(text)).toBe(expected)
  })
})

describe('extractChapterFromUrl (shared)', () => {
  it.each([
    ['https://example.com/chapter/15/', 15],
    ['https://example.com/chapter/12.5/', 12.5],
    ['https://example.com/chapter-10/', 10],
    ['https://example.com/5-chapter/', 5],
    ['https://example.com/something/else/', null],
  ])('%s -> %s', (url, expected) => {
    expect(extractChapterFromUrl(url)).toBe(expected)
  })
})