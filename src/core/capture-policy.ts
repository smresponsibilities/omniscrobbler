import type { MediaState } from '../types';
import { blocklist, isBlocked } from './blocklist';
import { isNotMedia } from './resolver/cache';

/** Read the current user policy; a failed read is not permission to capture. */
export async function capturePolicyAllows(state: MediaState): Promise<boolean> {
  try {
    return !isBlocked(state, await blocklist()) && !(await isNotMedia(state));
  } catch {
    return false;
  }
}

/** Recheck after asynchronous source and permission validation, near the actual write. */
export async function captureStillAllowed(
  state: MediaState,
  scope?: () => Promise<boolean>,
): Promise<boolean> {
  return (!scope || (await scope())) && (await capturePolicyAllows(state));
}
