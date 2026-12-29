import { describe, expect, it } from 'vitest';
import type { MediaState } from '../types';
import {
  createPlaybackRouteGuard,
  inheritPlayback,
  markPlaybackLoad,
  matchesPlaybackRoute,
  playbackOn,
  selectedPlayerIsPictureInPicture,
} from './playback-route';

const source: MediaState = {
  connectorId: 'generic-video',
  kind: 'show',
  rawTitle: 'Original episode',
  url: 'https://watch.example/old',
  season: 1,
  episode: 3,
  position: 25,
  progress: 0.25,
  duration: 100,
  capturedAt: 100,
  paused: false,
};
const next = { ...source, rawTitle: 'New episode', url: 'https://watch.example/new', episode: 4 };

describe('media route handoff', () => {
  it('blocks a stale player even after title changes, then accepts the verified new transport', () => {
    const guard = createPlaybackRouteGuard();
    const player = { currentSrc: 'blob:https://watch.example/opaque-a' };
    expect(guard.accept(playbackOn(source, player))).toBe(true);
    expect(guard.accept(playbackOn({ ...source, url: next.url }, player))).toBe(false);
    expect(guard.accept(playbackOn(next, player))).toBe(false);
    player.currentSrc = 'blob:https://watch.example/opaque-b';
    expect(guard.accept(playbackOn(next, player))).toBe(true);
    expect(guard.accept(playbackOn({ ...next, position: 51 }, player))).toBe(true);
    expect(Object.keys(next)).not.toContain('currentSrc');
    expect(JSON.stringify(next)).not.toContain('opaque-');
  });

  it('blocks stale metadata even after the new element plays', () => {
    const guard = createPlaybackRouteGuard();
    const a = { currentSrc: 'a' };
    const b = { currentSrc: 'b' };
    expect(guard.accept(playbackOn(source, a))).toBe(true);
    expect(guard.accept(playbackOn({ ...source, url: next.url }, b))).toBe(false);
    expect(guard.accept(playbackOn(next, b))).toBe(true);
  });

  it('keeps initial paused placeholder evidence from pinning the same player', () => {
    const guard = createPlaybackRouteGuard();
    const player = { currentSrc: 'a' };
    expect(guard.accept(playbackOn({ ...source, paused: true }, player))).toBe(true);
    expect(guard.accept(playbackOn({ ...source, rawTitle: 'Hydrated episode' }, player))).toBe(
      true,
    );
  });

  it('does not adopt title-only changes and supports a reused element with a new native metadata epoch', () => {
    const guard = createPlaybackRouteGuard();
    const player = { currentSrc: 'same-blob' };
    expect(guard.accept(playbackOn(source, player))).toBe(true);
    expect(guard.accept(playbackOn({ ...next, url: source.url }, player))).toBe(false);
    expect(guard.accept(playbackOn({ ...next, position: 2 }, player))).toBe(false);
    markPlaybackLoad(player);
    expect(guard.accept(playbackOn({ ...next, paused: true }, player))).toBe(false);
    expect(guard.accept(playbackOn(next, player))).toBe(true);
  });

  it('stays compatible with a quality switch on the same route and preserves original handoff evidence', () => {
    const guard = createPlaybackRouteGuard();
    const player = { currentSrc: 'codec-a' };
    expect(guard.accept(playbackOn(source, player))).toBe(true);
    player.currentSrc = 'codec-b';
    expect(guard.accept(playbackOn({ ...source }, player))).toBe(true);
    expect(guard.accept(playbackOn(next, player))).toBe(true);
  });

  it('preserves selected-player evidence when named connectors wrap the state', () => {
    const guard = createPlaybackRouteGuard();
    const player = { currentSrc: 'a' };
    const first = inheritPlayback(playbackOn({ ...source }, player), {
      ...source,
      connectorId: 'named',
    });
    const second = inheritPlayback(playbackOn({ ...next }, player), {
      ...next,
      connectorId: 'named',
    });
    expect(guard.accept(first)).toBe(true);
    expect(guard.accept(second)).toBe(false);
  });

  it('grants Picture-in-Picture priority only to the selected video', () => {
    const selected = { currentSrc: 'local' };
    const another = { currentSrc: 'local' };
    const sample = playbackOn({ ...source }, selected);
    expect(selectedPlayerIsPictureInPicture(sample, selected)).toBe(true);
    expect(selectedPlayerIsPictureInPicture(sample, another)).toBe(false);
    expect(selectedPlayerIsPictureInPicture(sample, null)).toBe(false);
    expect(selectedPlayerIsPictureInPicture({ ...sample }, selected)).toBe(false);
    expect(
      selectedPlayerIsPictureInPicture(
        playbackOn({ ...sample, kind: 'manga' }, selected),
        selected,
      ),
    ).toBe(false);
  });

  it('never manufactures video evidence for a different connector contract', () => {
    const guard = createPlaybackRouteGuard();
    expect(guard.accept({ ...next })).toBe(true);
    expect(guard.accept({ ...next, kind: 'manga' })).toBe(true);
  });
});

describe('worker playback route validation', () => {
  it('allows anchors but rejects stale same-origin paths, search routes, or hash routers', () => {
    expect(matchesPlaybackRoute(source, source.url + '#feedback')).toBe(true);
    expect(matchesPlaybackRoute(source, next.url)).toBe(false);
    expect(matchesPlaybackRoute(source, source.url + '?episode=4')).toBe(false);
    expect(matchesPlaybackRoute(source, source.url + '#/episode/4')).toBe(false);
    expect(matchesPlaybackRoute(source, 'https://other.example/old')).toBe(false);
    expect(matchesPlaybackRoute(source, undefined)).toBe(false);
  });

  it('keeps known same-video YouTube variants and rejects a new video ID', () => {
    const youtube = {
      ...source,
      kind: 'movie' as const,
      connectorId: 'youtube',
      url: 'https://www.youtube.com/watch?v=abcdefghijk',
    };
    expect(matchesPlaybackRoute(youtube, youtube.url + '&t=14s')).toBe(true);
    expect(matchesPlaybackRoute(youtube, 'https://www.youtube.com/watch?v=bbbbbbbbbbb')).toBe(
      false,
    );
    expect(matchesPlaybackRoute(youtube, 'https://user@www.youtube.com/watch?v=abcdefghijk')).toBe(
      false,
    );
  });
});
