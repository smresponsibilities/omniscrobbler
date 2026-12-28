import { describe, expect, it } from 'vitest';
import {
  addWork,
  journal,
  linkWorks,
  linkWorksReversible,
  undoLinkWorks,
  reviewRelationship,
  linkReviewedRelationship,
  RelationshipTargetChanged,
  unlinkReviewedRelationship,
  restoreReviewedRelationship,
} from './journal';

describe('reversible relationship add', () => {
  const fields = {
    title: 'Work',
    category: 'film' as const,
    creator: '',
    edition: '',
    status: 'planned' as const,
    note: '',
  };
  function seeded() {
    let data = addWork(journal(undefined), fields);
    data = addWork(data, { ...fields, title: 'Other' });
    const [first, second] = data.works;
    return { data, first: first!, second: second! };
  }
  it('adds a relationship and undoes it', () => {
    const { data, first, second } = seeded();
    const result = linkWorksReversible(data, first.id, second.id, 'related-to');
    expect(result.added).toBe(result.data.edges[0]!.id);
    expect(result.data.edges).toHaveLength(1);
    expect(undoLinkWorks(result.data, result.added!)).toEqual(data);
  });
  it('ignores a duplicate relationship and unknown undo IDs', () => {
    const { data, first, second } = seeded();
    const linked = linkWorks(data, first.id, second.id, 'related-to');
    const duplicate = linkWorksReversible(linked, first.id, second.id, 'related-to');
    expect(duplicate.added).toBeUndefined();
    expect(duplicate.data).toEqual(linked);
    expect(undoLinkWorks(linked, 'missing')).toEqual(linked);
  });
  it('removes only the chosen edge and keeps other relationships', () => {
    const { data, first, second } = seeded();
    const one = linkWorksReversible(data, first.id, second.id, 'related-to');
    const two = linkWorksReversible(one.data, second.id, first.id, 'revisits');
    expect(undoLinkWorks(two.data, one.added!).edges).toEqual([two.data.edges[1]]);
  });
  it('still rejects invalid relationships', () => {
    const { data, first } = seeded();
    expect(() => linkWorksReversible(data, first.id, first.id, 'related-to')).toThrow();
  });
  it('stores the selected direction and relationship and tolerates unrelated private edits', () => {
    const { data, first, second } = seeded();
    const review = reviewRelationship(data, first.id, second.id, 'cites');
    const current = {
      ...data,
      works: [
        { ...first, note: 'Updated privately' },
        { ...second, status: 'active' as const },
      ],
    };
    const result = linkReviewedRelationship(current, review);
    expect(result.data.edges).toMatchObject([{ from: first.id, to: second.id, relation: 'cites' }]);
    expect(result.data.works).toEqual(current.works);
    expect(linkReviewedRelationship(result.data, review).added).toBeUndefined();
  });
  it('rejects removal or repurposing of either reviewed endpoint, then allows explicit new review', () => {
    const { data, first, second } = seeded();
    const review = reviewRelationship(data, first.id, second.id, 'related-to');
    const changes = [
      [first],
      [second],
      [{ ...first, title: 'New source' }, second],
      [first, { ...second, category: 'book' as const }],
      [first, { ...second, creator: 'Changed creator' }],
    ];
    for (const works of changes) {
      const current = { ...data, works };
      expect(() => linkReviewedRelationship(current, review)).toThrow(RelationshipTargetChanged);
      expect(current.edges).toEqual([]);
    }
    const updated = { ...data, works: [first, { ...second, title: 'New target' }] };
    const now = reviewRelationship(updated, first.id, second.id, 'explains');
    expect(linkReviewedRelationship(updated, now).data.edges).toMatchObject([
      { from: first.id, to: second.id, relation: 'explains' },
    ]);
  });
  it('requires the original endpoint identities for unlink and its undo without weakening edge checks', () => {
    const { data, first, second } = seeded();
    const linked = linkWorks(data, first.id, second.id, 'cites');
    const shown = linked.edges[0]!;
    const endpoints = reviewRelationship(linked, first.id, second.id, 'cites');
    const changedTarget = { ...second, title: 'Repurposed target' };
    expect(() =>
      unlinkReviewedRelationship({ ...linked, works: [first, changedTarget] }, shown, endpoints),
    ).toThrow(/Review the current works before unlinking/);
    const removal = unlinkReviewedRelationship(linked, shown, endpoints);
    expect(removal.data.edges).toHaveLength(0);
    expect(restoreReviewedRelationship(removal.data, removal.removed!)).toEqual(linked);
    expect(() =>
      restoreReviewedRelationship(
        { ...removal.data, works: [first, changedTarget] },
        removal.removed!,
      ),
    ).toThrow(/Nothing was restored/);
    const newerPair = linkWorks(removal.data, first.id, second.id, 'explains');
    expect(() => restoreReviewedRelationship(newerPair, removal.removed!)).toThrow(
      /Nothing was restored/,
    );
  });
});
