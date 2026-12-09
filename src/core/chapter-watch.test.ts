import { describe, expect, it } from 'vitest';
import {
  advanceChapter,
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
