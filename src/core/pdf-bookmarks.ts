import { get, update } from './storage';

export const PDF_BOOKMARK_KEY = 'pdf-bookmarks:v1';

export interface PdfBookmark {
  id: string;
  title: string;
  edition: string;
  page: number;
  pages: number;
  updatedAt: number;
}

export function validPdfBookmark(row: unknown): row is PdfBookmark {
  if (!row || typeof row !== 'object') return false;
  const item = row as PdfBookmark;
  return (
    typeof item.id === 'string' &&
    /^[a-f0-9-]{36}$/i.test(item.id) &&
    typeof item.title === 'string' &&
    !!item.title.trim() &&
    item.title.length <= 200 &&
    typeof item.edition === 'string' &&
    item.edition.length <= 200 &&
    Number.isSafeInteger(item.page) &&
    Number.isSafeInteger(item.pages) &&
    item.page >= 1 &&
    item.pages <= 100000 &&
    item.page <= item.pages &&
    Number.isSafeInteger(item.updatedAt) &&
    item.updatedAt >= 0
  );
}

function read(raw: unknown): PdfBookmark[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw) || raw.length > 500 || !raw.every(validPdfBookmark))
    throw new Error('Unsupported PDF bookmarks; existing data preserved.');
  if (new Set(raw.map((row) => row.id)).size !== raw.length)
    throw new Error('Conflicting bookmark identities.');
  return raw;
}

export function saveBookmark(
  rows: PdfBookmark[],
  fields: Omit<PdfBookmark, 'id' | 'updatedAt'>,
  id?: string,
  now = Date.now(),
): PdfBookmark[] {
  if (id && !rows.some((row) => row.id === id)) throw new Error('Bookmark no longer exists.');
  const row = {
    ...fields,
    title: fields.title.trim(),
    edition: fields.edition.trim(),
    id: id ?? crypto.randomUUID(),
    updatedAt: now,
  };
  if (!validPdfBookmark(row)) throw new Error('Enter a title and a page within the document.');
  const next = [row, ...rows.filter((item) => item.id !== row.id)];
  if (next.length > 500) throw new Error('At most 500 PDF bookmarks.');
  return next;
}

export async function listPdfBookmarks(): Promise<PdfBookmark[]> {
  return read(await get(PDF_BOOKMARK_KEY));
}

export async function changePdfBookmark(
  fields: Omit<PdfBookmark, 'id' | 'updatedAt'>,
  id?: string,
): Promise<void> {
  await update(PDF_BOOKMARK_KEY, (raw) => saveBookmark(read(raw), fields, id));
}

export async function deletePdfBookmark(id: string): Promise<void> {
  await update(PDF_BOOKMARK_KEY, (raw) => read(raw).filter((row) => row.id !== id));
}
