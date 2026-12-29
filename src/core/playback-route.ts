import type { MediaState } from '../types';
import { sourceMediaKey } from './media-identity';

interface Player {
  readonly currentSrc?: string;
}

// Inspected player and transport identifiers stay in the content process only.
const players = new WeakMap<MediaState, Player>();
const loads = new WeakMap<Player, number>();

export function playbackOn(state: MediaState, player: Player): MediaState {
  players.set(state, player);
  return state;
}

export function inheritPlayback(from: MediaState, to: MediaState): MediaState {
  const player = players.get(from);
  return player ? playbackOn(to, player) : to;
}

export function markPlaybackLoad(player: Player): void {
  loads.set(player, (loads.get(player) ?? 0) + 1);
}

export function isVideoObservation(state: MediaState): boolean {
  return state.kind === 'movie' || state.kind === 'show' || state.kind === 'anime';
}

function pageRoute(url: URL): string {
  // A regular in-page anchor is not a different playback route.
  return url.pathname + url.search + (/^#(?:\/|!)/.test(url.hash) ? url.hash : '');
}

/** A different player in the same document cannot lend its PiP priority to this sample. */
export function selectedPlayerIsPictureInPicture(
  state: MediaState,
  element: object | null | undefined,
): boolean {
  return isVideoObservation(state) && Boolean(element) && players.get(state) === element;
}

/** Equal same-origin explicit source IDs allow timestamp/tracking URL noise. */
export function matchesPlaybackRoute(state: MediaState, observedUrl: string | undefined): boolean {
  if (!observedUrl) return false;
  try {
    const expected = new URL(state.url);
    const observed = new URL(observedUrl);
    if (
      !['http:', 'https:'].includes(expected.protocol) ||
      expected.origin !== observed.origin ||
      expected.username ||
      expected.password ||
      observed.username ||
      observed.password
    )
      return false;
    const key = sourceMediaKey(state);
    return (
      (key !== undefined && sourceMediaKey({ ...state, url: observedUrl }) === key) ||
      pageRoute(expected) === pageRoute(observed)
    );
  } catch {
    return false;
  }
}

function identity(state: MediaState): string {
  return JSON.stringify([
    state.connectorId,
    state.kind,
    state.rawTitle.trim().toLowerCase(),
    state.season,
    state.episode,
  ]);
}

interface Snapshot {
  state: MediaState;
  player: Player;
  source: string;
  load: number;
  identity: string;
}

/** Fail closed during a same-document route handoff with old player or old metadata. */
export function createPlaybackRouteGuard() {
  let accepted: Snapshot | undefined;
  return {
    accept(state: MediaState): boolean {
      const player = players.get(state);
      if (!player || !isVideoObservation(state)) return true; // independent connector contract
      const next = {
        state,
        player,
        source: player.currentSrc ?? '',
        load: loads.get(player) ?? 0,
        identity: identity(state),
      };
      if (!accepted) {
        // Initial paused/placeholder metadata must not pin a route identity.
        if (!state.paused) accepted = next;
        return true;
      }
      const sameRoute = matchesPlaybackRoute(accepted.state, state.url);
      const sameTitle = accepted.identity === next.identity;
      const mediaChanged =
        accepted.player !== player ||
        (next.source !== '' && accepted.source !== next.source) ||
        next.load > accepted.load;
      if (sameRoute && sameTitle) {
        // Same-route quality changes are valid. Retain the original transport witness
        // rather than losing it if the next route URL follows a source change.
        if (!mediaChanged) accepted = next;
        return true;
      }
      if (!state.paused && mediaChanged && !sameTitle) {
        accepted = next;
        return true;
      }
      return false;
    },
  };
}
