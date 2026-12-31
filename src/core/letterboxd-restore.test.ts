import { expect, test } from 'vitest';
import {
  commitLetterboxd,
  readLetterboxdFile,
  reviewLetterboxd,
  undoLetterboxd,
} from './letterboxd-restore';
import type { Journal } from './journal';

test('previews a watched film exactly once, skips ambiguous years, and undo affects only its addition', async () => {
  const before = { version: 1, works: [], edges: [], occurrences: [] } satisfies Journal;
  const file = await readLetterboxdFile(
    new Blob([
      'Name,Year,Watched Date,Date,Letterboxd URI,Review\n' +
        'Film,2018,2026-11-20,2026-12-30,https://private.test,private review\n' +
        'film,2018,2026-11-19,2026-12-30,,\n' +
        'Ambiguous,2011,,,,\nAmbiguous,2020,,,,\n',
    ]),
  );
  const review = reviewLetterboxd(before, file);
  expect(review).toEqual({
    add: [{ title: 'Film', year: '2018', watched: '2026-11-20' }],
    skipped: 3,
  });
  const committed = commitLetterboxd(before, file, review);
  expect(committed.data.works[0]?.note).toBe('Letterboxd film (2018). Watched date: 2026-11-20');
  expect(committed.data.occurrences).toEqual([]);
  expect(() => commitLetterboxd(committed.data, file, review)).toThrow('Preview');
  expect(undoLetterboxd(committed.data, committed.added).works).toEqual([]);
});
