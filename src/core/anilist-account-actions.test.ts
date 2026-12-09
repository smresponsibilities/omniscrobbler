import { describe, expect, it } from 'vitest';
import { accountPreview, planAccountAction } from './anilist-account-actions';
const target = { id: 123, kind: 'anime' as const };
const body = {
  Viewer: { id: 9, name: 'User' },
  Media: { id: 123, type: 'ANIME', isFavourite: false, mediaListEntry: { id: 456, score: 70 } },
};
describe('separate AniList account actions', () => {
  it('uses existing entry ID and scoreRaw without progress or status mutation', () => {
    const preview = accountPreview(body, target);
    const plan = planAccountAction(preview, { kind: 'score', value: 8 });
    expect(plan?.variables).toEqual({ id: 456, score: 80 });
    expect(plan?.query).not.toMatch(/progress|status/);
    expect(planAccountAction(preview, { kind: 'score', value: 7 })).toBeUndefined();
    expect(() =>
      planAccountAction(
        accountPreview({ ...body, Media: { ...body.Media, mediaListEntry: null } }, target),
        { kind: 'score', value: 8 },
      ),
    ).toThrow();
  });
  it('binds account and media identity, plans toggle only on differing value', () => {
    const preview = accountPreview(body, target);
    expect(planAccountAction(preview, { kind: 'favourite', value: false })).toBeUndefined();
    expect(planAccountAction(preview, { kind: 'favourite', value: true })?.query).toContain(
      'ToggleFavourite(animeId:$id)',
    );
    expect(() => accountPreview(body, { id: 124, kind: 'anime' })).toThrow();
    expect(() => accountPreview(body, { id: 123, kind: 'manga' })).toThrow();
    expect(() => accountPreview({ ...body, Viewer: null }, target)).toThrow();
  });
});
