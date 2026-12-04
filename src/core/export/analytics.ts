import { LedgerDatabase, readRequest } from '../ledger/database';
import { scanHistory, selection, streamRevision } from './reader';
import type {
  ActivityBucket,
  AnalyticsOptions,
  DeliveryCounts,
  StreamingAnalytics,
} from './streaming-contract';

const DAY = 86_400_000;
const MAX_DATE = 8_640_000_000_000_000;
const TITLE_BATCH = 512;
type TitleCount = { title: string; count: number };

function windowSize(value: number | undefined, fallback: number): number {
  const size = value ?? fallback;
  if (!Number.isSafeInteger(size) || size < 1 || size > 1000)
    throw new RangeError('Invalid analytics window');
  return size;
}

function dayKey(value: number): string {
  return new Date(value).toISOString().slice(0, 10);
}

function weekStart(value: number): number {
  const date = new Date(value);
  const day = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() - day + 1);
  date.setUTCHours(0, 0, 0, 0);
  return date.getTime();
}

function monthKey(value: number, offset = 0): string {
  const date = new Date(value);
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + offset);
  return date.toISOString().slice(0, 7);
}

function buckets(size: number, key: (offset: number) => string): Map<string, number> {
  return new Map(Array.from({ length: size }, (_, i) => [key(i - size + 1), 0]));
}

function bump(map: Map<string, number>, key: string): void {
  const count = map.get(key);
  if (count !== undefined) map.set(key, count + 1);
}

function values(map: Map<string, number>): ActivityBucket[] {
  return Array.from(map, ([key, count]) => ({ key, count }));
}

function compareTitle(left: TitleCount, right: TitleCount): number {
  return (
    right.count - left.count || (left.title < right.title ? -1 : left.title > right.title ? 1 : 0)
  );
}

/** Exact top counts spill to a separate temporary database instead of retaining every title. */
class TitleTally {
  private readonly batch = new Map<string, number>();
  private scratch?: LedgerDatabase;
  private name?: string;

  constructor(private readonly signal?: AbortSignal) {}

  async add(title: string): Promise<void> {
    this.batch.set(title, (this.batch.get(title) ?? 0) + 1);
    if (this.batch.size >= TITLE_BATCH) await this.flush();
  }

  private async flush(): Promise<void> {
    this.signal?.throwIfAborted();
    if (!this.batch.size) return;
    if (!this.scratch) {
      this.name = 'omniscrobbler-cs101-titles-' + crypto.randomUUID();
      this.scratch = new LedgerDatabase(indexedDB, this.name);
    }
    const entries = Array.from(this.batch);
    await this.scratch.transact(['meta'], 'readwrite', (tx, finish) => {
      const store = tx.objectStore('meta');
      for (const [title, count] of entries) {
        readRequest(tx, store.get(title), (prior) => {
          this.signal?.throwIfAborted();
          store.put({ key: title, count: (prior?.count ?? 0) + count });
        });
      }
      finish(undefined);
    });
    this.batch.clear();
  }

  async top(limit: number): Promise<TitleCount[]> {
    if (!this.scratch) {
      return Array.from(this.batch, ([title, count]) => ({ title, count }))
        .sort(compareTitle)
        .slice(0, limit);
    }
    await this.flush();
    return this.scratch.transact(['meta'], 'readonly', (tx, finish) => {
      const top: TitleCount[] = [];
      readRequest(tx, tx.objectStore('meta').openCursor(), (cursor) => {
        this.signal?.throwIfAborted();
        if (!cursor) {
          finish(top);
          return;
        }
        const row = cursor.value as { key: string; count: number };
        top.push({ title: row.key, count: row.count });
        top.sort(compareTitle);
        if (top.length > limit) top.pop();
        cursor.continue();
      });
    });
  }

  async close(): Promise<void> {
    this.batch.clear();
    this.scratch?.close();
    const name = this.name;
    if (!name) return;
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.deleteDatabase(name);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error('Analytics scratch cleanup blocked'));
    });
  }
}

export async function analyzeHistory(
  database: LedgerDatabase,
  options: AnalyticsOptions,
): Promise<StreamingAnalytics> {
  const settings = selection(options);
  const { asOf, signal } = options;
  signal?.throwIfAborted();
  if (!Number.isSafeInteger(asOf) || asOf < 0 || asOf > MAX_DATE)
    throw new RangeError('Invalid analytics reference date');
  const days = windowSize(options.days, 84);
  const weeks = windowSize(options.weeks, 12);
  const months = windowSize(options.months, 12);
  const topLimit = windowSize(options.topLimit, 8);
  const daily = buckets(days, (offset) => dayKey(asOf + offset * DAY));
  const weekly = buckets(weeks, (offset) => dayKey(weekStart(asOf) + offset * 7 * DAY));
  const monthly = buckets(months, (offset) => monthKey(asOf, offset));
  const byKind = { movie: 0, show: 0, anime: 0, manga: 0, novel: 0 };
  const byDestination = new Map<string, Record<keyof DeliveryCounts, number>>();
  const tally = new TitleTally(signal);
  const revision = await streamRevision(database);
  let totalOccurrences = 0;
  let activeOccurrences = 0;
  let skippedMalformed = 0;
  let lastDay: number | undefined;
  let current = 0;
  let longestStreak = 0;
  try {
    for await (const row of scanHistory(database, settings, revision)) {
      if (row.kind === 'malformed') {
        skippedMalformed++;
        continue;
      }
      const value = row.value;
      totalOccurrences++;
      byKind[value.kind]++;
      for (const delivery of value.deliveries) {
        let counts = byDestination.get(delivery.destinationId);
        if (!counts) {
          counts = { delivered: 0, uncertain: 0, failed: 0, pending: 0 };
          byDestination.set(delivery.destinationId, counts);
        }
        counts[delivery.status]++;
      }
      if (!row.active || value.createdAt > asOf) continue;
      activeOccurrences++;
      bump(daily, dayKey(value.createdAt));
      bump(weekly, dayKey(weekStart(value.createdAt)));
      bump(monthly, monthKey(value.createdAt));
      const day = Math.floor(value.createdAt / DAY);
      if (lastDay !== day) {
        current = lastDay === day - 1 ? current + 1 : 1;
        longestStreak = Math.max(longestStreak, current);
        lastDay = day;
      }
      await tally.add(value.title);
    }
    const topTitles = await tally.top(topLimit);
    signal?.throwIfAborted();
    if ((await streamRevision(database)) !== revision)
      throw new Error('History changed before analytics completion');
    return {
      schemaVersion: 1,
      totalOccurrences,
      activeOccurrences,
      byKind,
      byDestination: Object.fromEntries(byDestination),
      daily: values(daily),
      weekly: values(weekly),
      monthly: values(monthly),
      currentStreak: lastDay === Math.floor(asOf / DAY) ? current : 0,
      longestStreak,
      topTitles,
      skippedMalformed,
    };
  } finally {
    await tally.close();
  }
}
