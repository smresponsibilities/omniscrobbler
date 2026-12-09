import { describe, expect, it } from 'vitest';
import { canonicalIsbn } from './isbn';
import {
  addWork,
  addOccurrence,
  deleteWork,
  journal,
  journalJsonl,
  removeEdition,
  saveEdition,
} from './journal';

const fields = {
  title: 'Book',
  creator: 'Author',
  category: 'book' as const,
  edition: 'Legacy',
  status: 'active' as const,
  note: '',
};

describe('canonical edition identity', () => {
  it('validates and normalizes equivalent ISBN-10 and ISBN-13', () => {
    expect(canonicalIsbn('0-306-40615-2')).toBe('9780306406157');
    expect(canonicalIsbn('978-0-306-40615-7')).toBe('9780306406157');
    expect(canonicalIsbn('0-8044-2957-X')).toBe('9780804429573');
    expect(canonicalIsbn('9780306406158')).toBeUndefined();
    expect(canonicalIsbn('1234567890128')).toBeUndefined();
  });

  it('keeps legacy work identity, rejects duplicate ISBNs and binds sessions to exact editions', () => {
    let data = addWork(addWork(journal(undefined), fields), fields);
    const [a, b] = data.works;
    const input = {
      workId: a!.id,
      label: 'First printing',
      format: 'print' as const,
      isbn: '0306406152',
    };
    data = saveEdition(data, input);
    const edition = data.editions![0]!;
    expect(data.works[0]).toEqual(a);
    expect(() => saveEdition(data, { ...input, workId: b!.id, isbn: '9780306406157' })).toThrow();
    const session = {
      workId: a!.id,
      editionId: edition.id,
      date: '2026-12-09',
      minutes: 15,
      completed: false,
    };
    expect(() => addOccurrence(data, { ...session, workId: b!.id })).toThrow();
    data = addOccurrence(data, session);
    expect(() => removeEdition(data, edition.id)).toThrow();
    expect(() => saveEdition(data, { ...input, format: 'ebook' }, edition.id)).toThrow();
    expect(
      saveEdition(data, { ...input, label: 'Corrected label' }, edition.id).editions![0]!.id,
    ).toBe(edition.id);
    expect(journalJsonl(data, true)).toContain(edition.id);
    expect(journalJsonl(data)).not.toContain('2026-12-09');
    expect(deleteWork(data, a!.id)).toMatchObject({ editions: [], occurrences: [], works: [b] });
  });

  it('reads existing v1 journals without inventing ISBNs or edition links', () => {
    const old = addWork(journal(undefined), fields);
    expect(journal(old)).toEqual(old);
    expect(old.editions).toBeUndefined();
  });
});
