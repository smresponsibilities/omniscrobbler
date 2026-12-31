import { beforeEach, expect, it, vi } from 'vitest';
import { importNetflixActivityReversible, reviewNetflixActivity } from './netflix-import';
import { importYouTubeActivity, reviewYouTubeActivity } from './youtube-import';
import { buildMigrationReview } from './migration-review';

const storage = vi.hoisted(() => new Map<string, unknown>());
vi.mock('./storage', () => ({
  get: async (key: string) => structuredClone(storage.get(key)),
  update: async (key: string, edit: (state: unknown) => unknown) => {
    storage.set(key, structuredClone(edit(structuredClone(storage.get(key)))));
  },
}));

beforeEach(() => {
  storage.clear();
  vi.stubGlobal('navigator', { locks: { request: vi.fn() } });
});

it('uses the reviewed Netflix store, previews duplicates, and reverses its batch', async () => {
  const file = new Blob(['Title,Date\nFixture Netflix,01/02/2024\n']);
  const plan = await buildMigrationReview('netflix', file, 'mdy');
  expect(plan.titles).toEqual(['Fixture Netflix']);
  expect(plan.destination).toBe('local-viewing-activity');
  const receipt = await plan.apply();
  expect(receipt.added).toBe(1);
  expect((await buildMigrationReview('netflix', file, 'mdy')).skipped).toBe(1);
  await receipt.undo();
  expect((await reviewNetflixActivity()).rows).toEqual([]);
});

it('won’t undo over a later same-store write or change other sources', async () => {
  const old = await reviewNetflixActivity();
  const receipt = await importNetflixActivityReversible(
    [{ title: 'Before', date: '2024-01-02', ordinal: 1 }],
    old,
  );
  await importNetflixActivityReversible(
    [{ title: 'Later', date: '2024-01-03', ordinal: 1 }],
    await reviewNetflixActivity(),
  );
  await importYouTubeActivity(
    [{ title: 'Other store', videoId: 'abcdefghijk', time: '2024-01-04T00:00:00Z' }],
    await reviewYouTubeActivity(),
  );
  await expect(receipt.undo()).rejects.toThrow(/changed since/);
  expect((await reviewNetflixActivity()).rows).toHaveLength(2);
  expect((await reviewYouTubeActivity()).rows).toHaveLength(1);
});
