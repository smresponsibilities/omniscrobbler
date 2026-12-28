import { describe, expect, it } from 'vitest';
import {
  addWork,
  journal,
  addOccurrence,
  linkWorks,
  saveEdition,
  removeWork,
  restoreWork,
  unlinkEdge,
  restoreEdge,
} from './journal';

describe('reversible journal actions', () => {
  const fields = {
    title: 'Work',
    category: 'book' as const,
    creator: 'Artist',
    edition: 'Edition',
    status: 'planned' as const,
    note: '',
  };
  function seeded() {
    let data = addWork(addWork(journal(undefined), fields), { ...fields, title: 'Other' });
    const [a, b] = data.works;
    data = saveEdition(data, { workId: a!.id, label: 'Print', format: 'print' });
    const editionId = data.editions![0]!.id;
    data = addOccurrence(data, {
      workId: a!.id,
      editionId,
      date: '2026-12-09',
      minutes: 15,
      completed: false,
    });
    data = linkWorks(data, a!.id, b!.id, 'related-to');
    return data;
  }
  it('removes a work with all dependents and restores that exact state', () => {
    const data = seeded();
    const workId = data.works[0]!.id;
    const result = removeWork(data, workId);
    expect(result.removed?.work.id).toBe(workId);
    expect(result.data.works).toHaveLength(1);
    expect(result.data.editions ?? []).toHaveLength(0);
    expect(result.data.occurrences).toHaveLength(0);
    expect(result.data.edges).toHaveLength(0);
    expect(restoreWork(result.data, result.removed!)).toEqual(data);
  });
  it('returns no removed work for an unknown id', () => {
    const data = seeded();
    const result = removeWork(data, 'missing');
    expect(result.removed).toBeUndefined();
    expect(result.data).toEqual(data);
  });
  it('rejects restoring a work that already exists', () => {
    const data = seeded();
    const result = removeWork(data, data.works[0]!.id);
    expect(() => restoreWork(data, result.removed!)).toThrow();
  });
  it('unlinks an edge and restores it at the same position', () => {
    const data = seeded();
    const edge = data.edges[0]!;
    const result = unlinkEdge(data, edge.id);
    expect(result.removed).toEqual({ edge, index: 0, peers: '[]' });
    expect(result.data.edges).toHaveLength(0);
    expect(restoreEdge(result.data, result.removed!)).toEqual(data);
  });
  it('guards stale unlink and restores a plain edge with independent activity intact', () => {
    const data = seeded();
    const shown = data.edges[0]!;
    expect(() =>
      unlinkEdge({ ...data, edges: [{ ...shown, relation: 'cites' }] }, shown.id, shown),
    ).toThrow('changed elsewhere');
    const { data: rest, removed } = unlinkEdge(data, shown.id, shown);
    const other = linkWorks(rest, shown.to, shown.from, 'revisits');
    const receipt = { ...removed!, edge: new Proxy(removed!.edge, {}) };
    const restored = restoreEdge(other, receipt);
    expect(structuredClone(restored.edges)).toEqual([shown, other.edges[0]]);
  });

  it('never replaces a later directed relationship or restores an orphan', () => {
    const data = seeded();
    const shown = data.edges[0]!;
    const { data: rest, removed } = unlinkEdge(data, shown.id, shown);
    for (const relation of ['related-to', 'revisits'] as const) {
      const relinked = linkWorks(rest, shown.from, shown.to, relation);
      expect(() => restoreEdge(relinked, removed!)).toThrow('changed after unlinking');
      expect(relinked.edges[0]?.relation).toBe(relation);
    }
    const missing = { ...rest, works: rest.works.filter(({ id }) => id !== shown.to) };
    expect(() => restoreEdge(missing, removed!)).toThrow('work was removed');
  });

  it('rejects restoring a duplicate edge', () => {
    const data = seeded();
    const edge = data.edges[0]!;
    const result = unlinkEdge(data, edge.id);
    const restored = restoreEdge(result.data, result.removed!);
    expect(() => restoreEdge(restored, result.removed!)).toThrow();
  });
});
