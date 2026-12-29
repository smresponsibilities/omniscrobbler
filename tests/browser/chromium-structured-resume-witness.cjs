// Runs in the already-installed settings page. Read-only, scoped to the one
// synthetic video tab, and does not reply to or intercept content messages.
function installResumeWitness({ tabId, approved }) {
  const clipped = 32;
  const events = [];
  let phase = 'baseline';
  let baselineDocument;
  let overflow = 0;
  const bucket = (value) =>
    value === approved
      ? 'approved'
      : value === approved + '?fixture=excluded'
        ? 'excluded'
        : typeof value === 'string'
          ? 'other'
          : 'unavailable';
  const record = (value) => {
    if (events.length === clipped) {
      events.shift();
      overflow = Math.min(overflow + 1, 999);
    }
    events.push({ phase, ...value });
  };
  const onTab = (id, change, tab) => {
    if (id !== tabId || tab.incognito) return;
    if (change.url === undefined && change.status === undefined && change.audible === undefined)
      return;
    record({
      event: 'browser-tab',
      route: bucket(change.url ?? tab.url),
      urlChanged: change.url !== undefined,
      status: change.status === 'loading' || change.status === 'complete' ? change.status : null,
      audible: tab.audible === true,
      active: tab.active === true,
    });
  };
  const onMessage = (message, sender) => {
    if (
      sender.tab?.id !== tabId ||
      sender.tab.incognito ||
      sender.frameId !== 0 ||
      message?.type !== 'heartbeat' ||
      message.state?.connectorId !== 'local-structured-video'
    )
      return;
    const doc = typeof sender.documentId === 'string' ? sender.documentId : undefined;
    if (phase === 'baseline') baselineDocument ??= doc;
    const epoch = message.fallbackNavigationEpoch;
    record({
      event: 'video-message',
      route: bucket(message.state.url),
      tabRoute: bucket(sender.tab.url),
      document:
        doc && baselineDocument ? (doc === baselineDocument ? 'same' : 'changed') : 'unavailable',
      lifecycle:
        sender.documentLifecycle === 'active'
          ? 'active'
          : typeof sender.documentLifecycle === 'string'
            ? 'inactive'
            : 'unavailable',
      epoch: Number.isSafeInteger(epoch) && epoch >= 0 && epoch <= 1000 ? epoch : null,
      paused: message.state.paused === true,
      audible: sender.tab.audible === true,
      active: sender.tab.active === true,
    });
  };
  chrome.tabs.onUpdated.addListener(onTab);
  chrome.runtime.onMessage.addListener(onMessage);
  return {
    mark(value) {
      if (value === 'excluded' || value === 'returning') phase = value;
    },
    async read() {
      const tab = await chrome.tabs.get(tabId);
      const window = tab.windowId >= 0 ? await chrome.windows.get(tab.windowId) : null;
      return {
        active: tab.active === true,
        audible: tab.audible === true,
        focusedWindow: window?.focused === true,
        route: bucket(tab.url),
        events: events.slice(),
        overflow,
      };
    },
    dispose() {
      chrome.tabs.onUpdated.removeListener(onTab);
      chrome.runtime.onMessage.removeListener(onMessage);
    },
  };
}

module.exports = { installResumeWitness };
