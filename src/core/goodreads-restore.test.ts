import { expect, it } from 'vitest';
import {
  commitGoodreads,
  readGoodreadsFile,
  reviewGoodreads,
  undoGoodreads,
} from './goodreads-restore';
import type { Journal } from './journal';

const empty: Journal = { version: 1, works: [], edges: [], occurrences: [] };
const csv = (text: string) =>
  new Blob(['Title,Author,ISBN,ISBN13,Exclusive Shelf,Date Read,Private Notes\r\n' + text]);
const book = 'Synthetic,Writer,0306406152,9780306406157,read,2024/02/29,private note\r\n';
it('previews qualified records, deduplicates ISBNs, and applies an inert book and edition without guessing time', async () => {
  const source = await readGoodreadsFile(csv(book + book + 'Bad,Writer,12,,read,,\r\n'));
  const preview = reviewGoodreads(empty, source);
  expect(preview).toEqual({
    add: [
      {
        title: 'Synthetic',
        author: 'Writer',
        isbn: '9780306406157',
        status: 'finished',
        date: '2024-02-29',
      },
    ],
    skipped: 2,
  });
  const result = commitGoodreads(empty, source, preview);
  expect(result.data.editions?.[0]?.isbn).toBe('9780306406157');
  expect(result.data.works[0]?.note).toBe('Goodreads read date: 2024-02-29');
  expect(result.data.occurrences).toEqual([]);
  expect(JSON.stringify(result.data)).not.toContain('private note');
  expect(reviewGoodreads(result.data, source).add).toEqual([]);
  expect(() => commitGoodreads(result.data, source, preview)).toThrow(/changed/);
  expect(undoGoodreads(result.data, result.added)).toEqual({ ...empty, editions: [] });
});
it('refuses conflicting duplicates and edited or referenced entries on undo without deleting anything', async () => {
  const source = await readGoodreadsFile(
    csv(book + 'Different,Writer,0306406152,9780306406157,to-read,,\r\n'),
  );
  expect(() => reviewGoodreads(empty, source)).toThrow(/conflicting/);
  const valid = await readGoodreadsFile(csv(book));
  const result = commitGoodreads(empty, valid, reviewGoodreads(empty, valid));
  const { work, edition } = result.added[0]!;
  const { id, workId, ...otherEditionFields } = edition;
  const reordered = { ...result.data, editions: [{ ...otherEditionFields, workId, id }] };
  expect(undoGoodreads(reordered, result.added)).toEqual({ ...empty, editions: [] });
  const newer = { ...result.data, editions: [{ ...edition, label: 'Updated' }] };
  expect(() => undoGoodreads(newer, result.added)).toThrow(/edition changed/);
  const inUse: Journal = {
    ...result.data,
    occurrences: [
      {
        id: 'manual',
        workId: work.id,
        editionId: edition.id,
        date: '2024-04-01',
        minutes: 10,
        completed: false,
        provenance: 'self-reported',
      },
    ],
  };
  expect(() => undoGoodreads(inUse, result.added)).toThrow(/later changes/);
  expect(inUse.occurrences).toHaveLength(1);
});
it('rejects missing/duplicate headers and oversized malformed inputs before a review', async () => {
  await expect(readGoodreadsFile(new Blob(['Title,Title,ISBN13,A\nA,B,C,D']))).rejects.toThrow(
    /headers/,
  );
  await expect(readGoodreadsFile(new Blob(['x'.repeat(2 * 1024 * 1024 + 1)]))).rejects.toThrow(
    /2 MiB/,
  );
  const source = await readGoodreadsFile(
    csv('Wrong,Writer,0306406152,9780140328721,read,2024/01/01,\r\n'),
  );
  expect(source).toEqual({ rows: [], invalid: 1 });
});
