import type { TrackerSession } from '../../types';

const PREFIX = 'parked-video:';
const MAX_PARKED_PER_TAB = 8;

export function parkedPlaybackKey(key: string, nativeDocument: string): string {
  return PREFIX + nativeDocument + ':' + key;
}

export function isParkedPlayback(key: string): boolean {
  return key.startsWith(PREFIX);
}

export function trimParkedPlayback(sessions: Record<string, TrackerSession>, tabId: number): void {
  const recent = Object.keys(sessions)
    .filter((key) => isParkedPlayback(key) && sessions[key]?.tabId === tabId)
    .sort((first, second) => sessions[second]!.lastSeenAt - sessions[first]!.lastSeenAt);
  for (const key of recent.slice(MAX_PARKED_PER_TAB)) delete sessions[key];
}
