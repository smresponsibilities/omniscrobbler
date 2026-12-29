import { beforeEach, describe, expect, it, vi } from 'vitest';

const { store } = vi.hoisted(() => ({ store: new Map<string, unknown>() }));

vi.mock('wxt/browser', async () => ({
  browser: {
    storage: (await import('../test/fake-storage')).fakeStorage(store),
  },
}));

import {
  ALTERNATE_RESUME_KEY,
  alternateResumeMaps,
  alternateResumeUrl,
  readAlternateResumes,
  removeAlternateResume,
  saveAlternateResume,
} from './alternate-resume';
import type { ScrobbleEvent } from '../types';

const event = {
  id: 'one',
  createdAt: 1000,
  startedOnly: false,
  status: 'pending',
  state: {
    connectorId: 'youtube',
    kind: 'movie',
    rawTitle: 'Film',
    url: 'https://www.youtube.com/watch?v=abcdefghijk',
    position: 3723,
    progress: 0.4,
    paused: true,
    capturedAt: 1,
  },
} as ScrobbleEvent;

beforeEach(() => store.clear());

describe('explicit alternate-source resume mappings', () => {
  it('stores only sanitized URLs and bounded metadata', async () => {
    const saved = await saveAlternateResume({
      workId: 'work-a',
      kind: 'movie',
      label: '  Mirror  ',
      url: 'https://vimeo.com/123?token=secret#t=2s',
      unit: 'seconds',
    });
    expect(saved).toMatchObject({
      workId: 'work-a',
      kind: 'movie',
      label: 'Mirror',
      url: 'https://vimeo.com/123#t=2s',
      unit: 'seconds',
    });
    expect(await readAlternateResumes()).toEqual([saved]);
    await expect(
      saveAlternateResume({
        workId: 'work-a',
        kind: 'movie',
        label: 'Bad',
        url: 'https://example.com/watch?token=secret',
        unit: 'none',
      }),
    ).rejects.toThrow(/URL/);
    await expect(
      saveAlternateResume({
        workId: 'work-a',
        kind: 'movie',
        label: '',
        url: 'https://vimeo.com/123',
        unit: 'none',
      }),
    ).rejects.toThrow(/label/i);
    await expect(
      saveAlternateResume({
        workId: 'work-a',
        kind: 'movie',
        label: 'No time support',
        url: 'https://example.com/video',
        unit: 'seconds',
      }),
    ).rejects.toThrow(/timestamp/i);
    await removeAlternateResume(saved.id);
    expect(await readAlternateResumes()).toEqual([]);
  });

  it('rejects malformed stored mappings instead of using them', () => {
    expect(alternateResumeMaps(undefined)).toEqual([]);
    expect(() => alternateResumeMaps({ bad: true })).toThrow();
    expect(() =>
      alternateResumeMaps([
        {
          id: 'x',
          workId: 'w',
          kind: 'movie',
          label: 'x',
          url: 'javascript:alert(1)',
          unit: 'none',
          updatedAt: 1,
        },
      ]),
    ).toThrow();
    expect(() => alternateResumeMaps([{ id: 'x' }])).toThrow();
  });

  it('derives a resume URL only for matching kinds and explicit unit equivalence', () => {
    const map = {
      id: 'm1',
      workId: 'work-a',
      kind: 'movie' as const,
      label: 'Mirror',
      url: 'https://www.youtube.com/watch?v=zzzzzzzzzzz',
      unit: 'seconds' as const,
      updatedAt: 1,
    };
    expect(alternateResumeUrl(map, event)).toBe(
      'https://www.youtube.com/watch?v=zzzzzzzzzzz&t=3723',
    );
    expect(alternateResumeUrl({ ...map, unit: 'none' }, event)).toBe(
      'https://www.youtube.com/watch?v=zzzzzzzzzzz',
    );
    expect(alternateResumeUrl({ ...map, kind: 'novel' }, event)).toBeUndefined();
    expect(
      alternateResumeUrl(map, {
        ...event,
        state: { ...event.state, position: Number.NaN },
      }),
    ).toBe('https://www.youtube.com/watch?v=zzzzzzzzzzz');
    expect(
      alternateResumeUrl({ ...map, url: 'https://example.com/video?x=1' }, event),
    ).toBeUndefined();
  });

  it('keeps mappings isolated by work and validates storage records', async () => {
    store.set(ALTERNATE_RESUME_KEY, {
      'work-a': {
        id: 'm1',
        workId: 'work-a',
        kind: 'movie',
        label: 'Mirror',
        url: 'https://www.youtube.com/watch?v=zzzzzzzzzzz',
        unit: 'none',
        updatedAt: 1,
      },
    });
    const rows = await readAlternateResumes('work-a');
    expect(rows).toHaveLength(1);
    expect(await readAlternateResumes('work-b')).toEqual([]);
    await removeAlternateResume('missing');
    expect(await readAlternateResumes('work-a')).toHaveLength(1);
  });
});
