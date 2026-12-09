import { describe, expect, it } from 'vitest';
import { readAiringEpisode } from './airing-schedule';

const media = { id: 123, type: 'ANIME', nextAiringEpisode: { episode: 4, airingAt: 1800000000 } };
const body = (value: unknown) => ({ data: { Media: value } });

describe('airing schedule identity', () => {
  it('accepts only the verified anime ID and explicit next episode', () => {
    expect(readAiringEpisode(body(media), 123)).toEqual(media.nextAiringEpisode);
    expect(readAiringEpisode(body({ ...media, nextAiringEpisode: null }), 123)).toBeNull();
  });

  it('rejects wrong IDs, types, malformed schedules and GraphQL errors', () => {
    expect(() => readAiringEpisode(body(media), 124)).toThrow();
    expect(() => readAiringEpisode(body({ ...media, type: 'MANGA' }), 123)).toThrow();
    expect(() => readAiringEpisode(body({ ...media, nextAiringEpisode: {} }), 123)).toThrow();
    expect(() => readAiringEpisode({ ...body(media), errors: [{}] }, 123)).toThrow();
  });
});
