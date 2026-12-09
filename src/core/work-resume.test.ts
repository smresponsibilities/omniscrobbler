import { describe, expect, it } from 'vitest';
import { collectResumeSource, safeResumeUrl, type WorkResumeSource } from './work-resume';
import { libraryKey } from './library';
import type { ScrobbleEvent } from '../types';

const event = {
  id: 'one',
  createdAt: 1000,
  startedOnly: true,
  status: 'pending',
  state: {
    connectorId: 'youtube',
    kind: 'movie',
    rawTitle: 'Video',
    url: 'https://www.youtube.com/watch?v=abcdefghijk&secret=token',
    position: 25,
  },
} as ScrobbleEvent;

describe('linked work resume', () => {
  it('removes unrelated YouTube parameters and preserves supported resume time', () => {
    expect(safeResumeUrl(event)).toBe('https://www.youtube.com/watch?v=abcdefghijk&t=25');
    expect(
      safeResumeUrl({
        ...event,
        state: { ...event.state, url: 'https://example.com/watch?token=secret' },
      }),
    ).toBeUndefined();
  });

  it('collects only exact linked identities and keeps their latest source evidence', () => {
    const sources = new Map<string, WorkResumeSource>();
    const key = libraryKey(event);
    const links = new Map([[key, { key, kind: 'movie' as const, workId: 'work' }]]);
    collectResumeSource(sources, links, { ...event, lastError: 'Cancelled by user' });
    expect(sources.size).toBe(0);
    collectResumeSource(sources, links, event);
    collectResumeSource(sources, links, {
      ...event,
      createdAt: 2000,
      state: { ...event.state, position: 45 },
    });
    collectResumeSource(sources, links, event);
    expect(sources.get(key)?.url).toContain('t=45');
    expect(sources.size).toBe(1);
  });
});
