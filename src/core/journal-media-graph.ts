import { RELATIONS, type Edge, type Journal, type Work } from './journal';

interface Hop {
  edge: Edge;
  from: Work;
  to: Work;
  forward: boolean;
}
export interface MediaPath {
  work: Work;
  steps: Hop[];
}

/** Shortest visible paths in the saved Journal graph. Direction is shown, never inferred. */
export function mediaPaths(data: Pick<Journal, 'works' | 'edges'>, rootId: string): MediaPath[] {
  const works = new Map(data.works.map((work) => [work.id, work]));
  const root = works.get(rootId);
  if (!root || works.size !== data.works.length) return [];
  const adjacent = new Map<string, Hop[]>();
  const link = (from: Work, to: Work, edge: Edge, forward: boolean) => {
    const list = adjacent.get(from.id) ?? [];
    list.push({ edge, from, to, forward });
    adjacent.set(from.id, list);
  };
  // Stable ID ordering means storage reorder cannot choose a different equal-length path.
  for (const edge of data.edges.toSorted((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
    const from = works.get(edge.from);
    const to = works.get(edge.to);
    if (!from || !to || from.id === to.id || !RELATIONS.includes(edge.relation)) continue;
    link(from, to, edge, true);
    link(to, from, edge, false);
  }
  const seen = new Set([root.id]);
  const queue: MediaPath[] = [{ work: root, steps: [] }];
  const result: MediaPath[] = [];
  for (const node of queue) {
    if (node.steps.length === 2) continue;
    for (const step of adjacent.get(node.work.id) ?? []) {
      if (seen.has(step.to.id)) continue;
      seen.add(step.to.id);
      const next = { work: step.to, steps: [...node.steps, step] };
      queue.push(next);
      if (next.work.category !== root.category) result.push(next);
    }
  }
  return result;
}

/** Summarize the same explicitly shown shortest paths, not all events or an inferred interest. */
export function summarizeMediaPaths(paths: readonly MediaPath[]) {
  const categories = new Map<Work['category'], number>();
  let direct = 0;
  for (const path of paths) {
    if (path.steps.length === 1) direct++;
    categories.set(path.work.category, (categories.get(path.work.category) ?? 0) + 1);
  }
  return {
    direct,
    twoSteps: paths.length - direct,
    categories: [...categories.entries()].sort(([left], [right]) =>
      left < right ? -1 : left > right ? 1 : 0,
    ),
  };
}
