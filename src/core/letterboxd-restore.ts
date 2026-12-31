import { addWork, type Journal, type Work } from './journal';
import { csvRows } from './netflix-import';
import { rollbackTrackerImport } from './tracker-import';

const CAP = 2 * 1024 * 1024;
interface Film {
  title: string;
  year: string;
  watched?: string;
}
export interface LetterboxdFile {
  rows: Film[];
  invalid: number;
}
export interface LetterboxdReview {
  add: Film[];
  skipped: number;
}
export type LetterboxdReceipt = Work;

export async function readLetterboxdFile(file: Blob): Promise<LetterboxdFile> {
  if (!file.size || file.size > CAP) throw new Error('Choose a Letterboxd CSV up to 2 MiB.');
  const raw = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
  const [header, ...rows] = csvRows(raw, 64, 'Too many Letterboxd columns.', CAP);
  const names = (header ?? []).map((h) => h.trim().toLowerCase().replaceAll(' ', ''));
  const index = names.indexOf(names.includes('name') ? 'name' : 'title');
  const yearIndex = names.indexOf('year'),
    dateIndex = names.indexOf('watcheddate');
  if (index < 0 || yearIndex < 0 || new Set(names).size !== names.length)
    throw new Error('Expected unique Name or Title and Year headers.');
  const result: LetterboxdFile = { rows: [], invalid: 0 };
  for (const row of rows) {
    const title = row[index]?.trim(),
      year = row[yearIndex]?.trim();
    if (
      row.length !== names.length ||
      !title ||
      title.length > 200 ||
      !/^[1-2]\d{3}$/.test(year ?? '')
    ) {
      result.invalid++;
      continue;
    }
    const rawDay = row[dateIndex]?.trim() ?? '';
    const day = new Date(rawDay + 'T00:00:00Z');
    const watched =
      /^\d{4}-\d{2}-\d{2}$/.test(rawDay) &&
      Number.isFinite(+day) &&
      day.toISOString().slice(0, 10) === rawDay
        ? rawDay
        : undefined;
    result.rows.push({ title, year: year!, ...(watched ? { watched } : {}) });
  }
  return result;
}
const key = (s: string) => s.trim().normalize('NFC').toLowerCase();

export function reviewLetterboxd(data: Journal, file: LetterboxdFile): LetterboxdReview {
  const existing = new Set(
    data.works.filter((w) => w.category === 'film').map((w) => key(w.title)),
  );
  const groups = new Map<string, Film[]>();
  for (const film of file.rows) {
    const title = key(film.title);
    const group = groups.get(title) ?? [];
    group.push(film);
    groups.set(title, group);
  }
  const result: LetterboxdReview = { add: [], skipped: file.invalid };
  for (const [title, group] of groups) {
    if (existing.has(title) || new Set(group.map((f) => f.year)).size !== 1) {
      result.skipped += group.length;
      continue;
    }
    const selected = group[0];
    if (!selected) continue;
    const watched = group
      .flatMap((f) => (f.watched ? [f.watched] : []))
      .sort()
      .at(-1);
    result.add.push({
      title: selected.title,
      year: selected.year,
      ...(watched ? { watched } : {}),
    });
    result.skipped += group.length - 1;
  }
  if (data.works.length + result.add.length > 500)
    throw new Error('Journal has reached 500 works.');
  return result;
}
export function commitLetterboxd(data: Journal, file: LetterboxdFile, reviewed: LetterboxdReview) {
  const fresh = reviewLetterboxd(data, file);
  if (JSON.stringify(fresh) !== JSON.stringify(reviewed))
    throw new Error('Preview the file again.');
  let next = data;
  const added: LetterboxdReceipt[] = [];
  for (const film of fresh.add) {
    next = addWork(next, {
      title: film.title,
      category: 'film',
      creator: '',
      edition: '',
      status: 'finished',
      note:
        'Letterboxd film (' +
        film.year +
        ').' +
        (film.watched ? ' Watched date: ' + film.watched : ''),
    });
    added.push({ ...next.works.at(-1)! });
  }
  return { data: next, added };
}
export function undoLetterboxd(data: Journal, added: readonly LetterboxdReceipt[]) {
  return rollbackTrackerImport(data, added);
}
