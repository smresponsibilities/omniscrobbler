import { browser } from 'wxt/browser';

/**
 * The bundle WXT builds from src/entrypoints/scrobbler.content.ts. The registration id is
 * the origin pattern itself, so one registration exists per granted origin and the same
 * value drives both register and unregister.
 */
const CONTENT_SCRIPT_PATH = 'content-scripts/scrobbler.js';

export async function registerSite(originPattern: string): Promise<void> {
  await browser.scripting.registerContentScripts([
    {
      id: originPattern,
      matches: [originPattern],
      js: [CONTENT_SCRIPT_PATH],
      runAt: 'document_idle',
    },
  ]);
}

export async function unregisterSite(originPattern: string): Promise<void> {
  await browser.scripting.unregisterContentScripts({ ids: [originPattern] });
}

/**
 * Startup probe: how many origins still carry a registration after a browser restart.
 * CS-012's per-origin "last successful read" view builds on this list.
 */
export async function logRegisteredSites(): Promise<void> {
  const scripts = await browser.scripting.getRegisteredContentScripts();
  console.log(`[content-scrobbler] ${scripts.length} registered site(s)`);
}
