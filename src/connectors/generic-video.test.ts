// Fixture-based tests for the generic video connector, per CS-007's acceptance list.
// Fixtures pin the markup (metadata extraction); player state that HTML cannot express
// (duration, currentTime, rendered size) is assigned onto parsed elements the way a
// browser would report it.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseHTML } from 'linkedom';
import { validMediaState } from '../core/message-boundary';
import { hasLongVideo } from './index';
import {
  readStreamingVideoState,
  readVideoState,
  type DocumentLike,
  type VideoElementLike,
} from './generic-video';

interface Rect {
  width: number;
  height: number;
}

function loadFixture(name: string): {
  doc: DocumentLike;
  videos: VideoElementLike[];
} {
  const html = readFileSync(join(process.cwd(), 'test/fixtures', name), 'utf8');
  const { document } = parseHTML(html);
  const videos = Array.from(document.querySelectorAll('video')) as unknown as VideoElementLike[];
  const doc: DocumentLike = {
    get title() {
      return document.querySelector('title')?.textContent ?? '';
    },
    querySelector: ((selectors: string) =>
      document.querySelector(selectors)) as DocumentLike['querySelector'],
    querySelectorAll: ((selectors: string) =>
      document.querySelectorAll(selectors)) as unknown as DocumentLike['querySelectorAll'],
  };
  return { doc, videos };
}

function playing(
  video: VideoElementLike | undefined,
  state: { duration: number; currentTime?: number; paused?: boolean; rect?: Rect },
): void {
  if (!video) throw new Error('fixture does not contain the expected video');
  video.duration = state.duration;
  video.currentTime = state.currentTime ?? 0;
  video.paused = state.paused ?? false;
  const rect = state.rect ?? { width: 1280, height: 720 };
  video.getBoundingClientRect = () => rect;
}

describe('generic-video fixtures', () => {
  it('discovers an open nested component video and uses the normal playback evidence', () => {
    const { document } = parseHTML(
      '<html><head><title>Player fixture</title></head><body><x-shell></x-shell></body></html>',
    );
    const root = document.querySelector('x-shell')!.attachShadow({ mode: 'open' });
    root.innerHTML = '<x-player></x-player>';
    const playerRoot = root.querySelector('x-player')!.attachShadow({ mode: 'open' });
    playerRoot.innerHTML = '<video></video>';
    const video = playerRoot.querySelector('video')! as unknown as VideoElementLike;
    playing(video, { duration: 120, currentTime: 31 });
    const doc = document as unknown as DocumentLike;
    expect(hasLongVideo(doc)).toBe(true);
    expect(readVideoState(doc, 'https://allowed.example/watch', 0)).toMatchObject({
      connectorId: 'generic-video',
      rawTitle: 'Player fixture',
      duration: 120,
      position: 31,
      paused: false,
    });
    video.checkVisibility = () => false;
    expect(hasLongVideo(doc)).toBe(false);
    expect(readVideoState(doc, 'https://allowed.example/watch', 0)).toBeNull();
  });

  it('fails closed when a component tree is too large to compare all shadow players', () => {
    const { document } = parseHTML(
      '<html><head><title>Large fixture</title></head><body><x-player></x-player></body></html>',
    );
    const root = document.querySelector('x-player')!.attachShadow({ mode: 'open' });
    root.innerHTML = '<video></video>';
    playing(root.querySelector('video')! as unknown as VideoElementLike, { duration: 120 });
    document.body.insertAdjacentHTML('beforeend', '<i></i>'.repeat(2100));
    expect(hasLongVideo(document as unknown as DocumentLike)).toBe(false);
  });

  it('does not enter closed components or request another frame’s document', () => {
    const { document } = parseHTML(
      '<html><head><title>Nothing to capture</title></head><body><x-player></x-player><iframe></iframe></body></html>',
    );
    const root = document.querySelector('x-player')!.attachShadow({ mode: 'closed' });
    root.innerHTML = '<video></video>';
    playing(root.querySelector('video')! as unknown as VideoElementLike, { duration: 120 });
    Object.defineProperty(document.querySelector('iframe'), 'contentDocument', {
      get() {
        throw new Error('must not inspect frames');
      },
    });
    const doc = document as unknown as DocumentLike;
    expect(hasLongVideo(doc)).toBe(false);
    expect(readVideoState(doc, 'https://allowed.example/watch', 0)).toBeNull();
  });

  it('does not report buffering, seeking or ended playback as active', () => {
    const { doc, videos } = loadFixture('bare-video.html');
    const video = videos[0]!;
    playing(video, { duration: 120, currentTime: 0 });
    video.readyState = 2;
    expect(readVideoState(doc, '', 0)?.paused).toBe(true);
    video.readyState = 3;
    expect(readVideoState(doc, '', 0)?.paused).toBe(false);
    video.seeking = true;
    expect(readVideoState(doc, '', 0)?.paused).toBe(true);
    video.seeking = false;
    video.ended = true;
    expect(readVideoState(doc, '', 0)?.paused).toBe(true);
  });

  it('reads a JSON-LD episode page: title, kind, season and episode', () => {
    const { doc, videos } = loadFixture('episode-jsonld.html');
    playing(videos[0], { duration: 2400, currentTime: 600 });
    expect(readVideoState(doc, 'https://stream.example/s3e12', 100)).toMatchObject({
      connectorId: 'generic-video',
      kind: 'show',
      rawTitle: 'The One Where It Ends',
      season: 3,
      episode: 12,
      position: 600,
      duration: 2400,
      progress: 0.25,
      paused: false,
      capturedAt: 100,
    });
  });

  it.each([
    ['6.25', 6.25],
    ['0', 0],
    ['6½', undefined],
    ['6.2501', undefined],
    ['0x10', undefined],
    ['1e2', undefined],
  ])(
    'preserves only explicit bounded decimal source episode %s and season zero',
    (observation, expected) => {
      const { doc, videos } = loadFixture('episode-jsonld.html');
      playing(videos[0], { duration: 2400, currentTime: 600 });
      doc.querySelectorAll('script[type="application/ld+json"]')[0]!.textContent = JSON.stringify({
        '@type': 'TVEpisode',
        name: 'Special',
        episodeNumber: observation,
        seasonNumber: '0',
      });
      const state = readStreamingVideoState(
        'crunchyroll',
        'anime',
        doc,
        'https://stream.example/special',
        1200,
      );
      expect(state).toMatchObject({ kind: 'anime', season: 0, rawTitle: 'Special' });
      expect(state?.episode).toBe(expected);
      expect(validMediaState(state)).toBe(true);
    },
  );

  it('prefers JSON-LD over the og:title decoy on the episode page', () => {
    const { doc, videos } = loadFixture('episode-jsonld.html');
    playing(videos[0], { duration: 2400 });
    // rawTitle asserted above; this guards the og:title decoy explicitly
    const state = readVideoState(doc, '', 0);
    expect(state?.rawTitle).not.toBe('StreamHub Player');
  });

  it('reads an Open Graph movie page and ignores non-media JSON-LD', () => {
    const { doc, videos } = loadFixture('movie-og.html');
    playing(videos[0], { duration: 7200, currentTime: 3600 });
    expect(readVideoState(doc, 'https://vault.example/movie', 0)).toMatchObject({
      kind: 'movie',
      rawTitle: 'Some Space Movie',
      progress: 0.5,
    });
  });

  it('falls back to document.title on a bare video page', () => {
    const { doc, videos } = loadFixture('bare-video.html');
    playing(videos[0], { duration: 300, currentTime: 300 });
    expect(readVideoState(doc, '', 0)).toMatchObject({
      kind: 'movie',
      rawTitle: 'Bare Page',
      paused: false,
    });
  });

  it('reads short videos >= 5s and skips ultra-short < 5s loops', () => {
    const { doc, videos } = loadFixture('bare-video.html');
    playing(videos[0], { duration: 15, currentTime: 5 });
    expect(readVideoState(doc, 'http://127.0.0.1:8123/clip.html', 0)).toMatchObject({
      duration: 15,
      progress: 5 / 15,
    });
    playing(videos[0], { duration: 3, currentTime: 1 });
    expect(readVideoState(doc, 'http://127.0.0.1:8123/clip.html', 0)).toBeNull();
  });

  it('returns null for a live stream with infinite duration', () => {
    const { doc, videos } = loadFixture('live-stream.html');
    playing(videos[0], { duration: Number.POSITIVE_INFINITY, currentTime: 4510 });
    expect(readVideoState(doc, '', 0)).toBeNull();
  });

  it('survives malformed JSON-LD and falls back to Open Graph', () => {
    const { doc, videos } = loadFixture('broken-jsonld.html');
    playing(videos[0], { duration: 900 });
    expect(readVideoState(doc, '', 0)?.rawTitle).toBe('Still Watchable');
  });

  it('picks the larger of two players by rendered area', () => {
    const { doc, videos } = loadFixture('two-videos.html');
    const [promo, feature] = videos;
    playing(promo, {
      duration: 1800,
      currentTime: 10,
      rect: { width: 320, height: 180 },
    });
    playing(feature, {
      duration: 1800,
      currentTime: 20,
      rect: { width: 1920, height: 1080 },
    });
    expect(readVideoState(doc, '', 0)?.position).toBe(20);
  });

  it('rejects layout-preserving hidden previews but keeps the smaller real feature', () => {
    const { doc, videos } = loadFixture('two-videos.html');
    const [preview, feature] = videos;
    playing(preview, { duration: 1800, currentTime: 950, rect: { width: 1280, height: 720 } });
    playing(feature, { duration: 1800, currentTime: 20, rect: { width: 480, height: 270 } });
    preview!.checkVisibility = (options) =>
      !options?.opacityProperty || !options.visibilityProperty || !options.contentVisibilityAuto;
    expect(readVideoState(doc, '', 0)?.position).toBe(20);
    feature!.checkVisibility = () => false;
    expect(hasLongVideo(doc)).toBe(false);
    expect(readVideoState(doc, '', 0)).toBeNull();
  });

  it.each([Number.NaN, Infinity, -1, 0])('refuses non-renderable media geometry %d', (width) => {
    const { doc, videos } = loadFixture('bare-video.html');
    playing(videos[0], { duration: 120, currentTime: 20, rect: { width, height: 200 } });
    expect(hasLongVideo(doc)).toBe(false);
    expect(readVideoState(doc, '', 0)).toBeNull();
  });

  it('prefers active playback over an equally large paused player, not a tiny preview', () => {
    const { doc, videos } = loadFixture('two-videos.html');
    playing(videos[0], { duration: 1800, currentTime: 10, rect: { width: 1280, height: 720 } });
    playing(videos[1], {
      duration: 1800,
      currentTime: 20,
      paused: true,
      rect: { width: 1280, height: 720 },
    });
    expect(readVideoState(doc, '', 0)?.position).toBe(10);
    playing(videos[0], { duration: 1800, currentTime: 10, rect: { width: 320, height: 180 } });
    expect(readVideoState(doc, '', 0)?.position).toBe(20);
  });

  it('reads Netflix-like episode with JSON-LD, OG video meta, and data attrs', () => {
    const { doc, videos } = loadFixture('netflix-episode.html');
    playing(videos[0], { duration: 2400, currentTime: 600 });
    expect(readVideoState(doc, 'https://netflix.com/watch/123', 100)).toMatchObject({
      connectorId: 'generic-video',
      kind: 'show',
      rawTitle: 'The Crown: Season 3 Episode 12',
      season: 3,
      episode: 12,
      position: 600,
      duration: 2400,
      progress: 0.25,
      paused: false,
      capturedAt: 100,
    });
  });

  it('reads Disney+ episode with OG video meta and JSON-LD', () => {
    const { doc, videos } = loadFixture('disney-plus-episode.html');
    playing(videos[0], { duration: 2700, currentTime: 900 });
    expect(readVideoState(doc, 'https://disneyplus.com/watch/456', 200)).toMatchObject({
      connectorId: 'generic-video',
      kind: 'show',
      rawTitle: 'The Mandalorian - Chapter 13: The Jedi',
      season: 2,
      episode: 5,
      position: 900,
      duration: 2700,
      progress: 1 / 3,
      paused: false,
      capturedAt: 200,
    });
  });

  it('reads Max movie with JSON-LD Movie type', () => {
    const { doc, videos } = loadFixture('max-movie.html');
    playing(videos[0], { duration: 6900, currentTime: 3450 });
    expect(readVideoState(doc, 'https://max.com/watch/789', 300)).toMatchObject({
      connectorId: 'generic-video',
      kind: 'movie',
      rawTitle: 'Dune',
      position: 3450,
      duration: 6900,
      progress: 0.5,
      paused: false,
      capturedAt: 300,
    });
  });

  it('reads Prime Video episode with OG video meta and JSON-LD', () => {
    const { doc, videos } = loadFixture('prime-video-episode.html');
    playing(videos[0], { duration: 3600, currentTime: 1800 });
    expect(readVideoState(doc, 'https://primevideo.com/watch/999', 400)).toMatchObject({
      connectorId: 'generic-video',
      kind: 'show',
      rawTitle: 'The Boys - Season 3 Episode 8',
      season: 3,
      episode: 8,
      position: 1800,
      duration: 3600,
      progress: 0.5,
      paused: false,
      capturedAt: 400,
    });
  });
});

describe('readStreamingVideoState', () => {
  it('uses real video playback progress alongside JSON-LD metadata', () => {
    const { doc, videos } = loadFixture('netflix-episode.html');
    playing(videos[0], { duration: 2400, currentTime: 1200, paused: false });
    const state = readStreamingVideoState(
      'netflix',
      'movie',
      doc,
      'https://www.netflix.com/watch/123',
      500,
    );
    expect(state).toMatchObject({
      connectorId: 'netflix',
      kind: 'show',
      rawTitle: 'The Crown: Season 3 Episode 12',
      season: 3,
      episode: 12,
      position: 1200,
      duration: 2400,
      progress: 0.5,
      paused: false,
      capturedAt: 500,
    });
  });

  it('returns null when no valid video is playing even if JSON-LD is present', () => {
    const { doc } = loadFixture('netflix-episode.html');
    expect(
      readStreamingVideoState('netflix', 'movie', doc, 'https://www.netflix.com/title/123', 500),
    ).toBeNull();
  });

  it('does not classify an anime episode as a regular TV series', () => {
    const { doc, videos } = loadFixture('netflix-episode.html');
    playing(videos[0], { duration: 2400, currentTime: 1200, paused: false });
    expect(
      readStreamingVideoState('crunchyroll', 'anime', doc, 'https://crunchyroll.com/watch/1', 500),
    ).toMatchObject({ kind: 'anime', season: 3, episode: 12 });
  });

  it('keeps site default kind like anime when JSON-LD type is VideoObject', () => {
    const { doc, videos } = loadFixture('movie-og.html');
    playing(videos[0], { duration: 1440, currentTime: 720, paused: false });
    const state = readStreamingVideoState(
      'crunchyroll',
      'anime',
      doc,
      'https://www.crunchyroll.com/watch/1',
      600,
    );
    expect(state).toMatchObject({
      connectorId: 'crunchyroll',
      kind: 'anime',
      progress: 0.5,
    });
  });
});

describe('bounded playback progress', () => {
  it.each([[1201, 1]])('clamps position %s to progress %s', (currentTime, progress) => {
    const { doc, videos } = loadFixture('bare-video.html');
    playing(videos[0], { duration: 1200, currentTime });
    expect(readVideoState(doc, 'https://example.com/watch', 0)?.progress).toBe(progress);
  });

  it.each([NaN, Infinity, -Infinity, -1])('rejects invalid position %s', (currentTime) => {
    const { doc, videos } = loadFixture('bare-video.html');
    playing(videos[0], { duration: 1200, currentTime });
    expect(readVideoState(doc, 'https://example.com/watch', 0)).toBeNull();
  });
});
