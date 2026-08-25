import { logRegisteredSites } from '../core/site-registration';

export default defineBackground(() => {
  // Startup probe: log how many origins still have the scrobbler registered, so a site
  // granted before a browser restart is visibly still tracked (CS-012 builds on this).
  void logRegisteredSites();
});
