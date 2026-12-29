import type { MediaState } from '../types';

export function musicOrigin(url: string): boolean {
  try {
    const value = new URL(url);
    return value.origin === 'https://music.youtube.com' && !value.username && !value.password;
  } catch {
    return false;
  }
}

/** A music claim never falls through to the ordinary video/reading destination pipeline. */
export function isMusicRoute(state: Pick<MediaState, 'connectorId' | 'url'>): boolean {
  return state.connectorId === 'youtube-music' || musicOrigin(state.url);
}

export function musicId(url: string): string | undefined {
  if (!musicOrigin(url)) return undefined;
  const parsed = new URL(url);
  const ids = parsed.searchParams.getAll('v');
  return parsed.pathname === '/watch' &&
    ids.length === 1 &&
    /^[A-Za-z0-9_-]{11}$/.test(ids[0] ?? '')
    ? ids[0]
    : undefined;
}

export interface MusicSample {
  videoId: string;
  title: string;
  artist: string;
  position: number;
  duration: number;
  paused: boolean;
  at: number;
}
export function musicSample(state: MediaState): MusicSample | undefined {
  const videoId = musicId(state.url);
  if (
    state.connectorId !== 'youtube-music' ||
    !videoId ||
    !state.rawTitle.trim() ||
    state.rawTitle.length > 500 ||
    !state.creator?.trim() ||
    state.creator.length > 500 ||
    typeof state.duration !== 'number' ||
    !Number.isFinite(state.duration) ||
    state.duration <= 30 ||
    state.duration > 86400 ||
    typeof state.position !== 'number' ||
    !Number.isFinite(state.position) ||
    state.position < 0 ||
    state.position > state.duration ||
    !Number.isSafeInteger(state.capturedAt) ||
    state.capturedAt < 0
  )
    return undefined;
  return {
    videoId,
    title: state.rawTitle.trim(),
    artist: state.creator.trim(),
    position: state.position,
    duration: state.duration,
    paused: state.paused,
    at: state.capturedAt,
  };
}

export interface MusicSession {
  firstAt: number;
  last: MusicSample;
  intervals: Array<[number, number]>;
  completed: boolean;
}
export interface ObservedListen {
  id: string;
  videoId: string;
  title: string;
  artist: string;
  listenedAt: number;
  observedSeconds: number;
  duration: number;
}
export function musicStep(
  prior: MusicSession | undefined,
  sample: MusicSample,
  id: string,
): { session: MusicSession; listen?: ObservedListen } {
  if (prior && sample.at <= prior.last.at) return { session: prior };
  const same =
    prior &&
    prior.last.videoId === sample.videoId &&
    prior.last.title === sample.title &&
    prior.last.artist === sample.artist &&
    prior.last.duration === sample.duration;
  if (!same)
    return { session: { firstAt: sample.at, last: sample, intervals: [], completed: false } };
  const intervals = prior.intervals.map(([a, b]): [number, number] => [a, b]);
  const elapsed = (sample.at - prior.last.at) / 1000;
  const delta = sample.position - prior.last.position;
  // At both endpoints require active audible playback; reject seeks and suspended gaps.
  if (
    !sample.paused &&
    !prior.last.paused &&
    elapsed > 0 &&
    elapsed <= 15 &&
    delta > 0 &&
    delta <= elapsed * 1.25 + 1
  ) {
    intervals.push([prior.last.position, sample.position]);
  }
  const merged: Array<[number, number]> = [];
  for (const interval of intervals.sort((a, b) => a[0] - b[0])) {
    const tail = merged.at(-1);
    if (tail && interval[0] <= tail[1]) tail[1] = Math.max(tail[1], interval[1]);
    else merged.push(interval);
  }
  const bounded = merged.length <= 256 ? merged : prior.intervals;
  const observed = bounded.reduce((total, [a, b]) => total + b - a, 0);
  const met = observed >= Math.min(sample.duration / 2, 240);
  const session = {
    firstAt: prior.firstAt,
    last: sample,
    intervals: bounded,
    completed: prior.completed || met,
  };
  return {
    session,
    ...(!prior.completed && met
      ? {
          listen: {
            id,
            videoId: sample.videoId,
            title: sample.title,
            artist: sample.artist,
            listenedAt: prior.firstAt,
            observedSeconds: observed,
            duration: sample.duration,
          },
        }
      : {}),
  };
}
