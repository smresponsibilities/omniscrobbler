import { CATEGORIES, type Category, type Journal } from './journal';

/** Count explicitly logged minutes only. Graph links and capture progress cannot infer duration. */
export function journalSessionTotals(data: Journal) {
  const works = new Map(data.works.map((row) => [row.id, row.category]));
  const seen = new Set<string>();
  const byCategory = new Map<
    Category,
    { sessions: number; minutes: number; completedSessions: number }
  >();
  for (const row of data.occurrences) {
    const category = works.get(row.workId);
    if (
      !category ||
      !CATEGORIES.includes(category) ||
      row.provenance !== 'self-reported' ||
      seen.has(row.id) ||
      !Number.isSafeInteger(row.minutes) ||
      row.minutes < 0 ||
      row.minutes > 1440
    )
      continue;
    seen.add(row.id);
    const total = byCategory.get(category) ?? { sessions: 0, minutes: 0, completedSessions: 0 };
    total.sessions++;
    total.minutes += row.minutes;
    if (row.completed === true) total.completedSessions++;
    byCategory.set(category, total);
  }
  return CATEGORIES.flatMap((category) => {
    const totals = byCategory.get(category);
    return totals ? [{ category, ...totals }] : [];
  });
}
