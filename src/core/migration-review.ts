import { changeJournal, readJournal, type Journal } from './journal';
import {
  activityKey,
  importNetflixActivityReversible,
  MAX_NETFLIX_BYTES,
  parseNetflixActivity,
  reviewNetflixActivity,
  type DateOrder,
} from './netflix-import';
import {
  importYouTubeActivityReversible,
  MAX_YOUTUBE_BYTES,
  parseYouTubeActivity,
  reviewYouTubeActivity,
  youtubeActivityKey,
} from './youtube-import';
import {
  commitGoodreads,
  readGoodreadsFile,
  reviewGoodreads,
  undoGoodreads,
} from './goodreads-restore';
import {
  commitLetterboxd,
  readLetterboxdFile,
  reviewLetterboxd,
  undoLetterboxd,
} from './letterboxd-restore';
import {
  applyTrackerImport,
  previewTrackerImport,
  readMalExport,
  rollbackTrackerImport,
} from './tracker-import';

export type MigrationFormat = 'netflix' | 'youtube' | 'letterboxd' | 'mal' | 'goodreads';

interface ImportReceipt {
  readonly added: number;
  undo: () => Promise<void>;
}

export interface MigrationReview {
  readonly titles: readonly string[];
  readonly skipped: number;
  readonly destination: 'local-viewing-activity' | 'journal';
  apply: () => Promise<ImportReceipt>;
}

async function journalReview<Input, Row extends { title: string }, Receipt>(
  file: Input,
  preview: (journal: Journal, file: Input) => { add: Row[]; skipped: number },
  apply: (
    journal: Journal,
    file: Input,
    reviewed: { add: Row[]; skipped: number },
  ) => { data: Journal; added: Receipt[] },
  undo: (journal: Journal, added: Receipt[]) => Journal,
): Promise<MigrationReview> {
  const reviewed = preview(await readJournal(), file);
  return {
    titles: reviewed.add.map((row) => row.title),
    skipped: reviewed.skipped,
    destination: 'journal',
    async apply() {
      let added: Receipt[] = [];
      await changeJournal((journal) => {
        const result = apply(journal, file, reviewed);
        added = result.added;
        return result.data;
      });
      return { added: added.length, undo: () => changeJournal((journal) => undo(journal, added)) };
    },
  };
}

async function viewingText(file: Blob, limit: number) {
  if (!file.size || file.size > limit)
    throw new Error('File is empty or exceeds the allowed size.');
  return new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
}

export async function buildMigrationReview(
  format: MigrationFormat,
  file: Blob,
  netflixDateOrder: DateOrder,
): Promise<MigrationReview> {
  if (format === 'netflix') {
    const incoming = parseNetflixActivity(
      await viewingText(file, MAX_NETFLIX_BYTES),
      netflixDateOrder,
    );
    const reviewed = await reviewNetflixActivity();
    const existing = new Set(reviewed.rows.map(activityKey));
    const additions = incoming.rows.filter((row) => !existing.has(activityKey(row)));
    return {
      titles: additions.map((row) => row.title),
      skipped: incoming.invalid + incoming.rows.length - additions.length,
      destination: 'local-viewing-activity',
      apply: () => importNetflixActivityReversible(incoming.rows, reviewed),
    };
  }
  if (format === 'youtube') {
    const incoming = parseYouTubeActivity(await viewingText(file, MAX_YOUTUBE_BYTES));
    const reviewed = await reviewYouTubeActivity();
    const existing = new Set(reviewed.rows.map(youtubeActivityKey));
    const additions = incoming.rows.filter((row) => !existing.has(youtubeActivityKey(row)));
    return {
      titles: additions.map((row) => row.title),
      skipped: incoming.invalid + incoming.rows.length - additions.length,
      destination: 'local-viewing-activity',
      apply: () => importYouTubeActivityReversible(incoming.rows, reviewed),
    };
  }
  if (format === 'letterboxd')
    return journalReview(
      await readLetterboxdFile(file),
      reviewLetterboxd,
      commitLetterboxd,
      undoLetterboxd,
    );
  if (format === 'goodreads')
    return journalReview(
      await readGoodreadsFile(file),
      reviewGoodreads,
      commitGoodreads,
      undoGoodreads,
    );
  return journalReview(
    await readMalExport(file),
    previewTrackerImport,
    applyTrackerImport,
    rollbackTrackerImport,
  );
}
