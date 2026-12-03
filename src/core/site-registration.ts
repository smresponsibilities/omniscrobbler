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
  console.log(`[omniscrobbler] ${scripts.length} registered site(s)`);
}

/**
 * Re-register dynamic content scripts for every host permission Chrome preserved across an
 * extension reload, update, or browser restart. Without this, Chrome keeps the host access
 * badge ("Has access") while wiping `getRegisteredContentScripts()`, silently stopping all
 * tracking until the user manually re-toggles every site.
 */
export async function reconcileSiteRegistrations(): Promise<{
  restored: string[];
  total: number;
}> {
  const [permissions, scripts] = await Promise.all([
    browser.permissions.getAll(),
    browser.scripting.getRegisteredContentScripts(),
  ]);
  const registeredIds = new Set(scripts.map((s) => s.id));
  const restored: string[] = [];

  for (const origin of permissions.origins ?? []) {
    if (registeredIds.has(origin)) continue;
    try {
      await registerSite(origin);
      registeredIds.add(origin);
      restored.push(origin);
    } catch {
      // One invalid or unsupported stored origin must not block restoring the rest.
    }
  }

  return { restored, total: registeredIds.size };
}
