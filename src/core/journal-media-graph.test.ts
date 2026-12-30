import { expect, it } from 'vitest';
import { mediaPaths, summarizeMediaPaths } from './journal-media-graph';
import type { Category, Edge, Work } from './journal';
const w = (id: string, category: Category, title = id): Work => ({
  id,
  title,
  category,
  creator: '',
  edition: '',
  status: 'planned',
  note: 'Not part of a path label',
});
const e = (id: string, from: string, to: string): Edge => ({ id, from, to, relation: 'part-of' });
const works = [
  w('a', 'book', 'Duplicate'),
  w('b', 'book'),
  w('c', 'film'),
  w('d', 'podcast'),
  w('e', 'series', 'Duplicate'),
  w('z', 'course'),
];
it('shows shortest user-authored routes across categories with explicit reverse direction', () => {
  const edges = [
    e('2', 'a', 'b'),
    e('3', 'b', 'c'),
    e('1', 'd', 'a'),
    e('4', 'c', 'z'),
    e('5', 'b', 'a'),
  ];
  const result = mediaPaths({ works, edges }, 'a');
  expect(
    result.map((r) => ({ work: r.work.id, hops: r.steps.map((s) => [s.edge.id, s.forward]) })),
  ).toEqual([
    { work: 'd', hops: [['1', false]] },
    {
      work: 'c',
      hops: [
        ['2', true],
        ['3', true],
      ],
    },
  ]);
  expect(mediaPaths({ works, edges: [...edges].reverse() }, 'a')).toEqual(result);
});
it('does not guess by title, read removed endpoints, or cross invalid edges', () => {
  expect(
    mediaPaths(
      { works, edges: [e('1', 'a', 'deleted'), e('2', 'deleted', 'c'), e('3', 'a', 'a')] },
      'a',
    ),
  ).toEqual([]);
  expect(mediaPaths({ works, edges: [] }, 'missing')).toEqual([]);
  expect(mediaPaths({ works: [...works, works[0]!], edges: [e('1', 'a', 'b')] }, 'a')).toEqual([]);
});
it('recomputes after a relationship is removed and favors a direct saved route', () => {
  const from = { works, edges: [e('1', 'a', 'b'), e('2', 'b', 'c'), e('4', 'a', 'c')] };
  expect(mediaPaths(from, 'a')[0]?.steps.map((s) => s.edge.id)).toEqual(['4']);
  expect(
    mediaPaths({ works, edges: from.edges.slice(0, 2) }, 'a')[0]?.steps.map((s) => s.edge.id),
  ).toEqual(['1', '2']);
  expect(mediaPaths({ works, edges: [] }, 'a')).toEqual([]);
});

it('reports direct and two-link reach and only the categories of distinct linked works', () => {
  const edges = [e('2', 'a', 'b'), e('3', 'b', 'c'), e('1', 'd', 'a'), e('5', 'b', 'a')];
  expect(summarizeMediaPaths(mediaPaths({ works, edges }, 'a'))).toEqual({
    direct: 1,
    twoSteps: 1,
    categories: [
      ['film', 1],
      ['podcast', 1],
    ],
  });
});
