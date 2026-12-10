import { describe, expect, it } from 'vitest';
import { parseGameSessions, mergeGameSessions } from './game-sessions';
const row = {
  version: 1,
  source: 'playnite-session',
  id: '01234567-89ab-cdef-0123-456789abcdef',
  gameId: '11234567-89ab-cdef-0123-456789abcdef',
  title: 'Game',
  seconds: 600,
  stoppedAt: 1700000000,
  installPath: 'private',
};
describe('native Playnite event export', () => {
  it('retains only session identity, game, duration and observed stop timestamp', () => {
    expect(parseGameSessions(JSON.stringify(row))).toEqual([
      { id: row.id, gameId: row.gameId, title: 'Game', seconds: 600, stoppedAt: 1700000000 },
    ]);
  });
  it('deduplicates reimports and rejects conflicting IDs and malformed rows', () => {
    const rows = parseGameSessions(JSON.stringify(row));
    expect(mergeGameSessions(rows, rows).added).toBe(0);
    expect(() => mergeGameSessions(rows, [{ ...rows[0]!, seconds: 601 }])).toThrow();
    expect(() =>
      parseGameSessions(JSON.stringify(row) + '\n' + JSON.stringify({ ...row, seconds: -1 })),
    ).toThrow();
  });
});
