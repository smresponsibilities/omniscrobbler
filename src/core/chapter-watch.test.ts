import { describe, expect, it } from 'vitest';
import {
  advanceChapter,
  chapterState,
  feedUrl,
  latestChapter,
  mangaId,
  type ChapterWatch,
} from './chapter-watch';
const manga = '01234567-89ab-cdef-0123-456789abcdef';
const chapterId = '11234567-89ab-cdef-0123-456789abcdef';
const now = Date.parse('2026-12-09T00:00:00Z');
const row = {
  id: chapterId,
  type: 'chapter',
  attributes: {
    chapter: '12.5',
    translatedLanguage: 'en',
    readableAt: '2026-12-08T00:00:00Z',
    publishAt: '2026-12-08T00:00:00Z',
    pages: 10,
    externalUrl: null,
  },
  relationships: [{ type: 'manga', id: manga }],
};
const payload = (data: unknown[]) => ({ result: 'ok', data });
describe('chapter discovery', () => {
  it('restricts requests to exact MangaDex work and selected language', () => {
    expect(mangaId('https://mangadex.org/title/' + manga + '/slug')).toBe(manga);
    expect(mangaId('https://mangadex.org.evil.test/title/' + manga)).toBeUndefined();
    expect(feedUrl(manga, 'en').searchParams.get('translatedLanguage[]')).toBe('en');
  });
  it('rejects mismatched, future, external and empty releases', () => {
    expect(latestChapter(payload([row]), manga, 'en', now)?.chapter).toBe(12.5);
    expect(latestChapter(payload([row]), manga, 'ja', now)).toBeUndefined();
    expect(
      latestChapter(payload([{ ...row, relationships: [] }]), manga, 'en', now),
    ).toBeUndefined();
    expect(
      latestChapter(
        payload([
          { ...row, attributes: { ...row.attributes, externalUrl: 'https://example.com' } },
        ]),
        manga,
        'en',
        now,
      ),
    ).toBeUndefined();
    expect(
      latestChapter(
        payload([{ ...row, attributes: { ...row.attributes, readableAt: '2027-01-01' } }]),
        manga,
        'en',
        now,
      ),
    ).toBeUndefined();
  });
  it('ignores malformed relationship IDs without poisoning a valid feed row', () => {
    const malformed = { ...row, relationships: [{ type: 'manga', id: 123 }] };
    expect(latestChapter(payload([malformed, row]), manga, 'en', now)?.chapter).toBe(12.5);
    expect(latestChapter(payload([malformed]), manga, 'en', now)).toBeUndefined();
  });

  it('accepts chapter zero as a baseline and advances once to chapter one', () => {
    const zero = { ...row, attributes: { ...row.attributes, chapter: '0' } };
    const release = latestChapter(payload([zero]), manga, 'en', now)!;
    expect(release.chapter).toBe(0);
    const watch: ChapterWatch = {
      mangaId: manga,
      language: 'en',
      label: 'Manga',
      token: 'zero',
      nextCheck: 0,
    };
    const baseline = advanceChapter(watch, release, now);
    expect(baseline.unseen).toBe(false);
    expect(chapterState({ version: 1, nextRequest: 0, watches: [baseline] }).watches).toEqual([
      baseline,
    ]);
    expect(advanceChapter(baseline, { ...release, chapter: 1 }, now).unseen).toBe(true);
  });

  it('establishes a baseline without treating alternate translations as new chapter numbers', () => {
    const watch: ChapterWatch = {
      mangaId: manga,
      language: 'en',
      label: 'Manga',
      token: 'one',
      nextCheck: 0,
    };
    const first = latestChapter(payload([row]), manga, 'en', now)!;
    const baseline = advanceChapter(watch, first, now);
    expect(baseline.unseen).toBe(false);
    expect(advanceChapter(baseline, { ...first, id: manga }, now).unseen).toBe(false);
    expect(advanceChapter(baseline, { ...first, chapter: 13 }, now).unseen).toBe(true);
  });
});
