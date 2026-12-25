export function normalizeProbeOrigin(raw) {
  const url = new URL(raw);
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash
  )
    throw new Error('Supply an HTTP(S) origin only, without credentials, path, query or fragment.');
  return url.origin;
}

// Runs only when the operator explicitly pastes the generated script into Options DevTools.
async function inspectSite(origin, tabId) {
  const api = globalThis.browser ?? globalThis.chrome;
  if (!api?.runtime?.id || !/^(chrome|moz)-extension:$/.test(location.protocol))
    throw new Error('Open the extension Options page first.');
  const url = new URL(origin);
  const pattern = url.protocol + '//' + url.hostname + '/*';
  const matches = (item) => {
    if (typeof item !== 'string') return false;
    const match = /^(\*|https?):\/\/([^/]+)\/\*$/.exec(item);
    if (!match || (match[1] !== '*' && match[1] + ':' !== url.protocol)) return false;
    const host = match[2];
    return host.startsWith('*.')
      ? url.hostname === host.slice(2) || url.hostname.endsWith('.' + host.slice(2))
      : url.hostname === host;
  };
  const granted = await api.permissions.contains({ origins: [pattern] });
  const scripts = await api.scripting.getRegisteredContentScripts();
  const stampKey = 'lastActivity:' + pattern;
  const data = await api.storage.local.get(['trackedSiteIntent', stampKey]);
  const intent = Array.isArray(data.trackedSiteIntent) && data.trackedSiteIntent.some(matches);
  const registered = scripts.some(
    (script) =>
      script.matches?.some(matches) &&
      script.js?.some((file) => file === 'content-scripts/scrobbler.js'),
  );
  const report = {
    schema: 1,
    scope: 'site-access-probe',
    at: Date.now(),
    granted,
    intent,
    registered,
    lastActivityAgeMs: Number.isSafeInteger(data[stampKey])
      ? Math.max(0, Date.now() - data[stampKey])
      : null,
    stage: !granted
      ? 'missing-host-permission'
      : !intent
        ? 'missing-tracking-intent'
        : !registered
          ? 'not-registered'
          : 'registered',
    tab: null,
  };
  if (tabId !== null && granted && intent && registered) {
    try {
      const tab = await api.tabs.get(tabId);
      if (new URL(tab.url).origin !== origin) {
        report.tab = { status: 'origin-mismatch' };
      } else {
        const [probe] = await api.scripting.executeScript({
          target: { tabId },
          func: () => ({
            started: globalThis.__omniscrobbler_started__ === true,
            ready: document.readyState,
            visible: document.visibilityState === 'visible',
          }),
        });
        const records = await api.runtime.sendMessage({ type: 'triage-inspect', tabId });
        const allowedReasons = [
          'background-session',
          'preview-session',
          'stale-session',
          'unmatched-site',
          'missing-host-permission',
          'missing-consent',
          'paused',
          'short-playback',
          'threshold-not-met',
          'disabled-destination',
          'missing-id',
          'ambiguous-id',
          'account-mismatch',
          'rate-limited',
          'capacity-rejected',
          'transport-error',
          'uncertain',
          'eligible',
          'delivered',
        ];
        report.tab = {
          status: 'probed',
          started: probe?.result?.started === true,
          ready: ['loading', 'interactive', 'complete'].includes(probe?.result?.ready)
            ? probe.result.ready
            : 'unknown',
          visible: probe?.result?.visible === true,
          reasons: Array.isArray(records)
            ? records
                .slice(0, 32)
                .map((row) => row.reason)
                .filter((reason) => allowedReasons.includes(reason))
            : [],
        };
      }
    } catch {
      report.tab = { status: 'unavailable' };
    }
  }
  console.log(JSON.stringify(report));
}

export function siteProbeScript(raw, tab = null) {
  const origin = normalizeProbeOrigin(raw);
  if (tab !== null && (!Number.isSafeInteger(tab) || tab < 0))
    throw new Error('Tab must be a nonnegative integer.');
  return '(' + inspectSite.toString() + ')(' + JSON.stringify(origin) + ', ' + tab + ');';
}
