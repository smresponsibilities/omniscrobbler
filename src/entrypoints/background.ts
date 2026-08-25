import { logRegisteredSites } from '../core/site-registration';
import { handleHeartbeat } from '../core/messages';
import type { MediaState, ScrobbleEvent } from '../types';

export default defineBackground(() => {
  // Startup probe: log how many origins still have the scrobbler registered, so a site
  // granted before a browser restart is visibly still tracked (CS-012 builds on this).
  void logRegisteredSites();

  // Registered at the top level of the worker so the listener exists before any async
  // work and survives MV3 restarts (CS-010).
  browser.runtime.onMessage.addListener(
    (message: unknown): Promise<ScrobbleEvent[]> | undefined => {
      if (
        typeof message !== 'object' ||
        message === null ||
        (message as { type?: string }).type !== 'heartbeat'
      ) {
        return undefined;
      }
      return handleHeartbeat((message as { state: MediaState }).state);
    },
  );
});
