import type { MediaState } from '../../types';
import type { Provenance } from './cascade-contract';

const provenance = new WeakMap<MediaState, Provenance>();

export function setExtraction(state: MediaState, value: Provenance): MediaState {
  provenance.set(state, value);
  return state;
}

export function getExtraction(state: MediaState): Provenance | undefined {
  return provenance.get(state);
}

/** Project only the closed enum fields across the content/background boundary. */
export function projectExtraction(value: unknown): Provenance | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const { tierUsed, fallbackReason } = value as Partial<Provenance>;
  if (
    (tierUsed !== null && tierUsed !== 1 && tierUsed !== 2 && tierUsed !== 3) ||
    (fallbackReason !== 'none' &&
      fallbackReason !== 'structured-missing' &&
      fallbackReason !== 'selector-missing' &&
      fallbackReason !== 'insufficient')
  )
    return undefined;
  return { tierUsed, fallbackReason };
}
