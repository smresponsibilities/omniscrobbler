import type { ScrobbleEvent } from '../types';
import { describe, expect, it } from 'vitest';
import {
  formatDuration,
  formatPercent,
  formatRelativeTime,
  coverStamp,
  displayKind,
  deliveryHelp,
  resumeSource,
  kindLabel,
  mediaLabel,
  statusLabel,
  localRecordStatus,
} from './format';

describe('formatPercent', () => {
  it('rounds 0..1 to a whole percent', () => {
    expect(formatPercent(0)).toBe('0%');
    expect(formatPercent(0.804)).toBe('80%');
    expect(formatPercent(1)).toBe('100%');
  });

  it('clamps values outside 0..1 instead of printing nonsense', () => {
    expect(formatPercent(-0.5)).toBe('0%');
    expect(formatPercent(3)).toBe('100%');
  });

  it('survives NaN from a half-read player', () => {
    expect(formatPercent(Number.NaN)).toBe('0%');
  });
});

describe('formatDuration', () => {
  it('formats seconds under a minute', () => {
    expect(formatDuration(45)).toBe('45s');
  });

  it('formats minutes under an hour', () => {
    expect(formatDuration(60)).toBe('1m');
    expect(formatDuration(600)).toBe('10m');
    expect(formatDuration(3599)).toBe('59m');
  });

  it('formats hours with the remaining minutes', () => {
    expect(formatDuration(3600)).toBe('1h');
    expect(formatDuration(5040)).toBe('1h 24m');
  });

  it('returns an empty string when there is no usable duration', () => {
    expect(formatDuration(undefined)).toBe('');
    expect(formatDuration(Number.NaN)).toBe('');
    expect(formatDuration(Number.POSITIVE_INFINITY)).toBe('');
    expect(formatDuration(-1)).toBe('');
  });
});

describe('formatRelativeTime', () => {
  const now = Date.UTC(2026, 0, 15, 12, 0, 0);

  it('collapses anything under a minute to "just now"', () => {
    expect(formatRelativeTime(now, now)).toBe('just now');
    expect(formatRelativeTime(now - 44_000, now)).toBe('just now');
  });

  it('counts minutes, hours and days', () => {
    expect(formatRelativeTime(now - 60_000, now)).toBe('1 min ago');
    expect(formatRelativeTime(now - 25 * 60_000, now)).toBe('25 min ago');
    expect(formatRelativeTime(now - 3 * 3_600_000, now)).toBe('3 h ago');
    expect(formatRelativeTime(now - 2 * 86_400_000, now)).toBe('2 d ago');
  });

  it('falls back to an absolute date beyond a week', () => {
    const old = now - 30 * 86_400_000;
    const expected = new Date(old).toLocaleDateString();
    expect(formatRelativeTime(old, now)).toBe(expected);
  });

  it('treats a clock skew into the future as "just now"', () => {
    expect(formatRelativeTime(now + 10_000, now)).toBe('just now');
  });
});

describe('mediaLabel', () => {
  it('names the season and episode without inventing a season', () => {
    expect(mediaLabel({ kind: 'show', season: 2, episode: 5 })).toBe('S2E5');
    expect(mediaLabel({ kind: 'show', episode: 7 })).toBe('Ep 7');
    expect(mediaLabel({ kind: 'anime', season: 1, episode: 12 })).toBe('S1E12');
  });

  it('names a chapter, keeping the fractional part', () => {
    expect(mediaLabel({ kind: 'manga', chapter: 12 })).toBe('Chapter 12');
    expect(mediaLabel({ kind: 'manga', chapter: 12.5 })).toBe('Chapter 12.5');
    expect(mediaLabel({ kind: 'novel', chapter: 3 })).toBe('Chapter 3');
  });

  it('prefixes the volume when a chapter has one', () => {
    expect(mediaLabel({ kind: 'manga', volume: 4, chapter: 12.5 })).toBe('Vol 4 · Chapter 12.5');
  });

  it('returns null when there is nothing to name', () => {
    expect(mediaLabel({ kind: 'movie' })).toBeNull();
    expect(mediaLabel({ kind: 'show' })).toBeNull();
  });
});

describe('six-category display labels', () => {
  it.each([
    ['movie', 'generic-video', 'https://vimeo.com/123', 'Video', 'Video'],
    ['movie', 'generic-video', 'https://www.hulu.com/watch/123', 'Movie', 'Film'],
    ['show', 'netflix', 'https://www.netflix.com/watch/123', 'Series', 'Series'],
    ['anime', 'generic-video', 'https://www.hidive.com/watch/123', 'Anime', 'Anime'],
    ['manga', 'mangadex', 'https://mangadex.org/chapter/123', 'Manga', 'Manga'],
    ['manga', 'webtoons', 'https://www.webtoons.com/en/viewer', 'Manga', 'Manga'],
    ['novel', 'royal-road', 'https://www.royalroad.com/fiction/1/x/chapter/1', 'Novel', 'Novel'],
  ] as const)('labels %s on %s correctly', (kind, connectorId, url, label, stamp) => {
    const state = { kind, connectorId, url };
    expect(displayKind(state)).toBe(label);
    expect(coverStamp(state)).toBe(stamp);
  });
});

describe('kindLabel', () => {
  it('gives every media kind a human label', () => {
    expect(kindLabel('movie')).toBe('Movie');
    expect(kindLabel('show')).toBe('Series');
    expect(kindLabel('anime')).toBe('Anime');
    expect(kindLabel('manga')).toBe('Manga');
    expect(kindLabel('novel')).toBe('Novel');
  });
});

describe('local record status', () => {
  it('distinguishes local completion from processing and an incomplete start', () => {
    expect(localRecordStatus({ status: 'pending' })).toBe('Local');
    expect(localRecordStatus({ status: 'pending', resolutionPending: false })).toBe('Local');
    expect(localRecordStatus({ status: 'pending', resolutionPending: true })).toBe('Processing');
    expect(localRecordStatus({ status: 'pending', startedOnly: true })).toBe('Started');
    expect(localRecordStatus({ status: 'pending', alternateRelease: true })).toBe(
      'Alternate release · local',
    );
    expect(localRecordStatus({ status: 'pending', releaseReview: 'kept-local' })).toBe(
      'Kept local',
    );
    expect(localRecordStatus({ status: 'queued' })).toBe('Queued');
  });
});

describe('statusLabel', () => {
  it('gives every event status a human label', () => {
    expect(statusLabel('pending')).toBe('Pending');
    expect(statusLabel('needs-confirmation')).toBe('Needs review');
    expect(statusLabel('queued')).toBe('Queued');
    expect(statusLabel('sent')).toBe('Sent');
    expect(statusLabel('failed')).toBe('Failed');
  });
});

describe('resume source and recovery', () => {
  it('reopens only validated web URLs and uses YouTube timestamps for unfinished videos', () => {
    const state = {
      connectorId: 'youtube',
      kind: 'movie',
      url: 'https://www.youtube.com/watch?v=abc',
      position: 42.7,
    };
    const entry = { state, startedOnly: true } as ScrobbleEvent;
    expect(resumeSource(entry)).toBe('https://www.youtube.com/watch?v=abc&t=42');
    expect(resumeSource({ ...entry, startedOnly: false })).toBe(state.url);
    expect(
      resumeSource({ ...entry, state: { ...entry.state, url: 'javascript:alert(1)' } }),
    ).toBeUndefined();
    expect(
      resumeSource({ ...entry, state: { ...entry.state, url: 'https://u:p@example.com/' } }),
    ).toBeUndefined();
  });

  it('resumes Vimeo and Twitch VODs without modifying unrelated or live URLs', () => {
    const entry = {
      startedOnly: true,
      state: { position: 3723, url: 'https://vimeo.com/123?share=copy#t=2s' },
    } as ScrobbleEvent;
    expect(resumeSource(entry)).toBe('https://vimeo.com/123?share=copy#t=1h2m3s');
    entry.state.url = 'https://www.twitch.tv/videos/123';
    expect(resumeSource(entry)).toBe('https://www.twitch.tv/videos/123?t=1h2m3s');
    entry.state.url = 'https://www.twitch.tv/channel';
    expect(resumeSource(entry)).toBe(entry.state.url);
    entry.state.url = 'https://vimeo.com.evil.test/123';
    expect(resumeSource(entry)).toBe(entry.state.url);
    entry.state.url = 'https://vimeo.com/123';
    entry.state.live = true;
    expect(resumeSource(entry)).toBe(entry.state.url);
  });

  it('gives a useful next action without exposing raw error details in the message', () => {
    expect(deliveryHelp('HTTP 401')).toContain('Reconnect');
    expect(deliveryHelp('uncertain receipt')).toContain('Review the receipt');
    expect(deliveryHelp('network failure')).toContain('Check the network');
    expect(deliveryHelp('unexpected raw detail')).not.toContain('unexpected raw detail');
  });
});
