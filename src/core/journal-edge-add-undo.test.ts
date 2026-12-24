import { describe, expect, it } from 'vitest';
import { addWork, journal, linkWorks, linkWorksReversible, undoLinkWorks } from './journal';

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
});
