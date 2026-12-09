import { describe, expect, it } from 'vitest';
import { compareGames, parsePlaynite } from './playnite-import';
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
