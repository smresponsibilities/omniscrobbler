import type { ScrobbleEvent } from '../types';
import { canonicalIsbn } from './isbn';
import type { Journal, WorkStatus } from './journal';

type Kind = 'anime' | 'manga';
const bound = 2 * 1024 * 1024;
const utf8 = new TextEncoder();

function xml(text: string) {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}
function legalText(value: string) {
  return (
    value.length <= 200 &&
    value.trim().length > 0 &&
    [...value].every((c) => {
      const n = c.codePointAt(0)!;
      return (
        (n >= 32 || n === 9 || n === 10 || n === 13) &&
        !(n >= 0xd800 && n <= 0xdfff) &&
        n !== 0xfffe &&
        n !== 0xffff
      );
    })
  );
}

/** Export only explicitly reviewed or already accepted MAL identities. No scores or guessed totals. */
export function exportMalProgress(events: readonly ScrobbleEvent[], kind: Kind) {
  const works = new Map<number, { units: Set<number>; title: string; newest: number }>();
  for (const event of events) {
    const rawId = String(event.resolved?.ids.mal ?? '');
    const id = /^[1-9]\d{0,9}$/.test(rawId) ? Number(rawId) : 0;
    const title = event.resolved?.title ?? '';
    const unit = kind === 'anime' ? event.state.episode : event.state.chapter;
    if (
      event.state.kind !== kind ||
      event.resolved?.kind !== kind ||
      (event.resolved.source !== 'user' && event.delivered.mal !== 'ok') ||
      event.startedOnly ||
      event.state.live ||
      event.lastError === 'Cancelled by user' ||
      event.releaseReview === 'unreviewed' ||
      event.status === 'needs-confirmation' ||
      !Number.isInteger(id) ||
      id < 1 ||
      id > 2_147_483_647 ||
      !legalText(title) ||
      typeof unit !== 'number' ||
      !Number.isInteger(unit) ||
      unit < 1 ||
      unit > 999999 ||
      // MAL progress is series-scoped, not a season-relative episode number.
      (kind === 'anime' && event.state.season !== undefined && event.state.season !== 1)
    )
      continue;
    const entry = works.get(id) ?? { units: new Set<number>(), title, newest: 0 };
    entry.units.add(unit);
    if (
      event.createdAt > entry.newest ||
      (event.createdAt === entry.newest && title < entry.title)
    ) {
      entry.title = title;
      entry.newest = event.createdAt;
    }
    works.set(id, entry);
  }
  const anime = kind === 'anime';
  const rows: string[] = [];
  let skipped = 0;
  for (const [id, { title, units }] of [...works].sort(([a], [b]) => a - b)) {
    let progress = 0;
    while (units.has(progress + 1)) progress++;
    if (progress === 0) {
      skipped++;
      continue;
    }
    rows.push(
      anime
        ? `<anime><series_animedb_id>${id}</series_animedb_id><series_title>${xml(title)}</series_title><series_episodes>0</series_episodes><my_watched_episodes>${progress}</my_watched_episodes><my_status>Watching</my_status><update_on_import>0</update_on_import></anime>`
        : `<manga><manga_mangadb_id>${id}</manga_mangadb_id><manga_title>${xml(title)}</manga_title><manga_chapters>0</manga_chapters><my_read_chapters>${progress}</my_read_chapters><my_status>Reading</my_status><update_on_import>0</update_on_import></manga>`,
    );
  }
  const content =
    '<?xml version="1.0" encoding="UTF-8"?>\n<myanimelist>\n' +
    rows.join('\n') +
    '\n</myanimelist>\n';
  if (rows.length > 5000 || utf8.encode(content).length > bound)
    throw new Error('MAL file exceeds the portable limit.');
  return { content, total: rows.length, skipped, filename: 'myanimelist-' + kind + '.xml' };
}

const shelf: Record<WorkStatus, string> = {
  planned: 'to-read',
  wishlist: 'to-read',
  active: 'currently-reading',
  finished: 'read',
};
function isCalendarDay(day: string) {
  const value = new Date(day + 'T00:00:00Z');
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(day) &&
    Number.isFinite(+value) &&
    value.toISOString().startsWith(day + 'T')
  );
}

function csv(raw: string) {
  const text = /^[\t\r\n]|^[\p{White_Space}\p{Cf}]*[=+@-]/u.test(raw.normalize('NFKC'))
    ? "'" + raw
    : raw;
  return /[",\n\r]/.test(text) ? '"' + text.replaceAll('"', '""') + '"' : text;
}

/** One explicitly recorded ISBN-13 per book; avoid guessing when editions disagree. */
export function exportGoodreads(data: Journal) {
  const books = data.works.filter((work) => work.category === 'book');
  const rows = books.flatMap((book) => {
    const editions = (data.editions ?? []).filter((item) => item.workId === book.id && item.isbn);
    const ids = [
      ...new Set(
        editions.flatMap((item) => {
          const isbn = canonicalIsbn(item.isbn ?? '');
          return isbn ? [isbn] : [];
        }),
      ),
    ];
    if (
      ids.length !== 1 ||
      !shelf[book.status] ||
      !legalText(book.title) ||
      (book.creator && !legalText(book.creator))
    )
      return [];
    const id = ids[0]!;
    const date =
      book.status === 'finished'
        ? data.occurrences
            .filter(
              (o) =>
                o.workId === book.id &&
                o.completed &&
                o.editionId &&
                editions.some((e) => e.id === o.editionId && canonicalIsbn(e.isbn ?? '') === id) &&
                isCalendarDay(o.date),
            )
            .map((o) => o.date)
            .sort()
            .at(-1)
        : undefined;
    return [{ id, title: book.title, creator: book.creator, shelf: shelf[book.status], date }];
  });
  const counts = new Map<string, number>();
  for (const row of rows) counts.set(row.id, (counts.get(row.id) ?? 0) + 1);
  const unique = rows
    .filter((row) => counts.get(row.id) === 1)
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  const content =
    'Title,Author,ISBN13,Exclusive Shelf,Date Read\r\n' +
    unique
      .map(
        ({ title, creator, id, shelf, date }) =>
          [csv(title), csv(creator), id, shelf, (date ?? '').replaceAll('-', '/')].join(',') +
          '\r\n',
      )
      .join('');
  if (utf8.encode(content).length > bound)
    throw new Error('Goodreads file exceeds the portable limit.');
  return {
    content,
    total: unique.length,
    skipped: books.length - unique.length,
    filename: 'goodreads-journal-books.csv',
  };
}
