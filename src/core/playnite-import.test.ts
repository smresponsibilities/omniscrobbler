import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearGames,
  compareGames,
  loadGames,
  parsePlaynite,
  replaceGames,
} from './playnite-import';

const { store, beforeSet } = vi.hoisted(() => ({
  store: new Map<string, unknown>(),
  beforeSet: vi.fn(),
}));
vi.mock('wxt/browser', async () => ({
  browser: { storage: (await import('../test/fake-storage')).fakeStorage(store, { beforeSet }) },
}));
beforeEach(() => {
  store.clear();
  beforeSet.mockReset();
});
const game = {
  id: '01234567-89ab-cdef-0123-456789abcdef',
  title: 'Game',
  seconds: 3600,
  installPath: 'private',
};
const parse = (games: unknown[]) =>
  parsePlaynite(JSON.stringify({ version: 1, source: 'playnite', games }));
describe('Playnite snapshots', () => {
  it('retains only stable ID, title and total seconds', () => {
    expect(parse([game]).rows).toEqual([{ id: game.id, title: game.title, seconds: 3600 }]);
  });
  it('does not turn cumulative playtime into new sessions or sum snapshots', () => {
    const old = parse([game]).rows;
    expect(compareGames(old, old)).toEqual({ added: 0, changed: 0, decreased: 0, removed: 0 });
    expect(compareGames(old, parse([{ ...game, seconds: 1200 }]).rows)).toEqual({
      added: 0,
      changed: 1,
      decreased: 1,
      removed: 0,
    });
  });
  it('rejects duplicate IDs and ignores invalid counters', () => {
    expect(() => parse([game, { ...game, id: game.id.toUpperCase() }])).toThrow();
    expect(parse([{ ...game, seconds: -1 }, game]).skipped).toBe(1);
  });
});

describe('Playnite snapshot persistence', () => {
  it('replaces and reloads 100 snapshots without accumulating counters', async () => {
    for (let index = 0; index < 100; index++) {
      const seconds = index % 3 === 0 ? 0 : (100 - index) * 60;
      const rows = parse([{ ...game, seconds }]).rows;
      await replaceGames(rows);
      expect(await loadGames()).toEqual(rows);
    }
    await clearGames();
    expect(await loadGames()).toEqual([]);
  });

  it('keeps the previous snapshot when persistence fails and permits a fresh retry', async () => {
    const old = parse([game]).rows;
    const next = parse([{ ...game, seconds: 60 }]).rows;
    await replaceGames(old);
    beforeSet.mockImplementationOnce(() => {
      throw new Error('Storage unavailable');
    });
    await expect(replaceGames(next)).rejects.toThrow('Storage unavailable');
    expect(await loadGames()).toEqual(old);
    await replaceGames(next);
    expect(await loadGames()).toEqual(next);
  });
});
