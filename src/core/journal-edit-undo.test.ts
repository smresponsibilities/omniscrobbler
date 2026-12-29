import { describe, expect, it } from 'vitest';
import {
  addOccurrence,
  addWork,
  editWork,
  editWorkReversible,
  journal,
  journalWorkDetails,
  rebaseWorkDetails,
  WorkEditReviewChanged,
  removeReviewedWork,
  reviewWorkRemoval,
  setWorkStatus,
  setWorkStatusReversible,
  undoWorkEdit,
  undoWorkStatus,
} from './journal';

const fields = {
  title: 'Original',
  creator: 'Writer',
  edition: 'One',
  note: 'Private note',
  category: 'book' as const,
  status: 'planned' as const,
};

function workFixture() {
  const data = addWork(journal(undefined), fields);
  const viewed = journalWorkDetails(data.works[0]!);
  return { data, viewed, id: data.works[0]!.id };
}

describe('reviewed Journal work changes and undo', () => {
  it('merges a new title without resurrecting a private note deleted in another tab', () => {
    const { data, viewed, id } = workFixture();
    const cleaned = editWork(data, id, { ...viewed, note: '' });
    const result = editWorkReversible(cleaned, id, { ...viewed, title: '  Renamed  ' }, viewed);
    expect(result.data.works[0]).toMatchObject({ title: 'Renamed', note: '' });
    expect(result.edit?.previous.note).toBe('');
    expect(undoWorkEdit(result.data, id, result.edit!)).toEqual(cleaned);
  });

  it('refuses same-field conflicts and treats already-applied intent as no undo belonging to this view', () => {
    const { data, viewed, id } = workFixture();
    const external = editWork(data, id, { ...viewed, note: 'Newer private note' });
    expect(() =>
      editWorkReversible(external, id, { ...viewed, note: 'Stale edit' }, viewed),
    ).toThrow('changed in another tab');
    const unchanged = editWorkReversible(
      external,
      id,
      { ...viewed, note: 'Newer private note' },
      viewed,
    );
    expect(unchanged).toEqual({ data: external });
    expect(() => editWorkReversible(data, 'missing', viewed, viewed)).toThrow('no longer exists');
  });

  it('re-reviews the newest version while preserving only fields actually edited in the draft', () => {
    const { data, viewed, id } = workFixture();
    const latest = editWork(data, id, {
      ...viewed,
      title: 'Peer title',
      note: 'Peer private note',
    });
    const current = journalWorkDetails(latest.works[0]!);
    const draft = { ...viewed, title: 'Approved draft title', edition: 'Revised draft edition' };
    expect(() => editWorkReversible(latest, id, draft, viewed)).toThrow(WorkEditReviewChanged);
    const reviewed = rebaseWorkDetails(draft, viewed, current);
    expect(reviewed).toEqual({ ...current, title: draft.title, edition: draft.edition });
    const newer = editWork(latest, id, { ...current, title: 'Changed again while reviewing' });
    expect(() => editWorkReversible(newer, id, reviewed, current)).toThrow(WorkEditReviewChanged);
    expect(editWorkReversible(latest, id, reviewed, current).data.works[0]).toMatchObject(reviewed);
  });

  it('treats a whitespace-only title edit as unchanged and cannot overwrite an absent work', () => {
    const { data, viewed, id } = workFixture();
    const current = { ...viewed, title: 'New title', note: '' };
    expect(rebaseWorkDetails({ ...viewed, title: '  Original  ' }, viewed, current)).toEqual(
      current,
    );
    expect(() => editWorkReversible({ ...data, works: [] }, id, viewed, viewed)).toThrow(
      WorkEditReviewChanged,
    );
  });

  it('undo touches only its own fields and refuses an overlapping newer edit or deleted work', () => {
    const { data, viewed, id } = workFixture();
    const saved = editWorkReversible(data, id, { ...viewed, title: 'Renamed' }, viewed);
    const after = journalWorkDetails(saved.data.works[0]!);
    const independent = editWork(saved.data, id, { ...after, note: '' });
    expect(undoWorkEdit(independent, id, saved.edit!).works[0]).toMatchObject({
      title: viewed.title,
      note: '',
    });
    const newer = editWork(saved.data, id, { ...after, title: 'Completely new title' });
    expect(() => undoWorkEdit(newer, id, saved.edit!)).toThrow('Nothing was undone');
    expect(() => undoWorkEdit({ ...data, works: [] }, id, saved.edit!)).toThrow('no longer exists');
  });

  it('preserves newer status during stale changes and undo while allowing ordinary undo', () => {
    const { data, id } = workFixture();
    const local = setWorkStatusReversible(data, id, 'active', 'planned');
    expect(undoWorkStatus(local.data, id, local.edit!)).toEqual(data);
    expect(() => setWorkStatusReversible(local.data, id, 'wishlist', 'planned')).toThrow(
      'changed in another tab',
    );
    const newer = setWorkStatus(local.data, id, 'finished');
    expect(() => undoWorkStatus(newer, id, local.edit!)).toThrow('Nothing was undone');
  });

  it('rejects deleting unreviewed activity or metadata without blocking unrelated work', () => {
    const { data, id, viewed } = workFixture();
    const review = reviewWorkRemoval(data, id);
    const newActivity = addOccurrence(data, {
      workId: id,
      date: '2026-12-01',
      minutes: 12,
      completed: true,
    });
    expect(() => removeReviewedWork(newActivity, review)).toThrow('Review it again');
    const newNote = editWork(data, id, { ...viewed, note: 'Later private note' });
    expect(() => removeReviewedWork(newNote, review)).toThrow('Review it again');
    const other = addWork(data, { ...fields, title: 'Unrelated' });
    expect(removeReviewedWork(other, review).data.works).toEqual([other.works[1]]);
    expect(() => removeReviewedWork(journal(undefined), review)).toThrow('Review it again');
  });
});
