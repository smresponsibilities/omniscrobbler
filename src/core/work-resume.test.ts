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

  it('keeps only Vimeo and Twitch IDs and supported timestamps', () => {
    const at = (url: string, startedOnly = false) =>
      safeResumeUrl({ ...event, startedOnly, state: { ...event.state, url, position: 3723 } });
    expect(at('https://vimeo.com/123?share=copy&token=secret#t=2s', true)).toBe(
      'https://vimeo.com/123#t=1h2m3s',
    );
    expect(at('https://vimeo.com/123?token=secret#t=bad')).toBeUndefined();
    expect(at('https://vimeo.com/channels/staffpicks')).toBeUndefined();
    expect(at('https://www.twitch.tv/videos/123?t=2s&token=secret', true)).toBe(
      'https://www.twitch.tv/videos/123?t=1h2m3s',
    );
    expect(at('https://www.twitch.tv/videos/123?t=bad')).toBeUndefined();
    expect(at('https://www.twitch.tv/channel?token=secret')).toBeUndefined();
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
