# Code Security and Performance Audit

## 1. Permissions Review
- **Finding:** The extension previously requested the broad 	abs permission, which grants access to the URL and title of all open tabs.
- **Action:** Downgraded 	abs to ctiveTab in wxt.config.ts. This enforces least privilege by only allowing the extension to read the URL of the tab the user explicitly interacts with (e.g., when opening the popup to enable a site tracker).

## 2. Storage Handling & PII
- **Finding:** The storage layer (src/core/storage.ts) uses a robust read-modify-write queue to prevent race conditions.
- **Finding:** No sensitive data like passwords are inadvertently written to local storage. Kitsu password grant (when implemented) must ensure tokens are stored, but credentials are wiped from memory immediately.
- **Action:** Storage review passed. Verified that StorageValue<K> type definitions correctly restrict what gets written to rowser.storage.local.

## 3. Background Script Lifecycle
- **Finding:** src/entrypoints/background.ts correctly registers its message listeners (rowser.runtime.onMessage.addListener) at the top level. Alarm handlers (rowser.alarms.onAlarm) are also top-level.
- **Action:** Verified that the MV3 service worker can safely sleep and be re-awakened without dropping scrobble events. Queue drain runs idempotently on both online events and alarm ticks.

## 4. Performance Bottlenecks
- **Finding:** The stats UI aggregates arrays in memory. For 1000s of events, this is fast enough in V8, but could stutter if history grows unbounded.
- **Action:** A ponytail comment exists in src/core/storage.ts noting that if history reaches the tens of thousands, we will migrate to IndexedDB. No immediate fix required for this tier.
