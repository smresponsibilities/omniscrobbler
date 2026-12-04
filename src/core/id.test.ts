import { describe, expect, it } from 'vitest';
import { generateOccurrenceId, scrobbleEventId } from './id';

const identity = { kind: 'show' as const, title: 'Series X', season: 1, episode: 2 };

describe('scrobbleEventId', () => {
  it('is deterministic for identical inputs', async () => {
    const a = await scrobbleEventId(identity, 1_000_000);
    const b = await scrobbleEventId(identity, 1_000_000);
    expect(a).toBe(b);
  });

  it('yields one id when the same episode is watched twice in one UTC day', async () => {
    const morning = Date.UTC(2026, 0, 15, 1, 30, 0);
    const evening = Date.UTC(2026, 0, 15, 23, 10, 0);
    expect(await scrobbleEventId(identity, morning)).toBe(await scrobbleEventId(identity, evening));
  });

  it('yields a different id on the next UTC day', async () => {
    const lateNight = Date.UTC(2026, 0, 15, 23, 59, 59);
    const nextEvening = Date.UTC(2026, 0, 16, 22, 0, 0);
    expect(await scrobbleEventId(identity, lateNight)).not.toBe(
      await scrobbleEventId(identity, nextEvening),
    );
  });

  it('flips exactly at the UTC midnight boundary', async () => {
    const lastMillisecond = Date.UTC(2026, 0, 15, 23, 59, 59, 999);
    const firstOfNextDay = lastMillisecond + 1;
    expect(firstOfNextDay).toBe(Date.UTC(2026, 0, 16, 0, 0, 0, 0));
    expect(await scrobbleEventId(identity, lastMillisecond)).not.toBe(
      await scrobbleEventId(identity, firstOfNextDay),
    );
  });

  it('separates episodes, seasons and fractional chapters', async () => {
    const at = Date.UTC(2026, 5, 1);
    const base = await scrobbleEventId(identity, at);
    expect(await scrobbleEventId({ ...identity, episode: 3 }, at)).not.toBe(base);
    expect(await scrobbleEventId({ ...identity, season: 2 }, at)).not.toBe(base);
    expect(
      await scrobbleEventId({ ...identity, season: undefined, episode: undefined }, at),
    ).not.toBe(base);
    expect(await scrobbleEventId({ kind: 'manga', title: 'Series X', chapter: 12.5 }, at)).not.toBe(
      await scrobbleEventId({ kind: 'manga', title: 'Series X', chapter: 12 }, at),
    );
    expect(await scrobbleEventId({ kind: 'movie', title: 'Series X' }, at)).not.toBe(base);
  });

  it('returns a 64-character lowercase hex SHA-256 digest', async () => {
    const id = await scrobbleEventId(identity, 0);
    expect(id).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('generateOccurrenceId (RFC 9562 UUIDv7)', () => {
  it('encodes the full 48-bit timestamp, version and RFC variant', () => {
    const timestamp = Date.UTC(2026, 11, 4);
    const id = generateOccurrenceId(timestamp);
    expect(id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
    expect(Number.parseInt(id.replaceAll('-', '').slice(0, 12), 16)).toBe(timestamp);
  });

  it('produces distinct IDs at the same millisecond', () => {
    const ids = Array.from({ length: 1000 }, () => generateOccurrenceId(1796342400000));
    expect(new Set(ids).size).toBe(ids.length);
  });
});
