# Rollback Runbook — OmniScrobbler

Procedures for rolling back broken releases, handling storage schema migrations, and recovering user data.

---

## 1. Code and Release Rollback

OmniScrobbler is an MV3 browser extension distributed via the Chrome Web Store (CWS) and Mozilla Add-ons (AMO). Neither store allows rolling back to a previous binary version directly; store policy mandates strictly increasing semantic version numbers.

### Hotfix and Rollback Procedure

1. **Identify the stable commit**: Locate the git tag of the last known stable release (e.g., `v1.0.0`).
2. **Branch for rollback**:
   ```bash
   git checkout -b hotfix/rollback-to-stable
   ```
3. **Revert problematic commits**:
   ```bash
   git revert <bad-commit-hash>
   ```
4. **Bump version**:
   Increment the patch version in `package.json` beyond the broken release (e.g., `1.0.1` -> `1.0.2`).
5. **Verify quality gates**:
   ```bash
   pnpm lint && pnpm check && pnpm test && pnpm build && pnpm build:firefox
   ```
6. **Tag and trigger release**:
   ```bash
   git commit -am "chore(release): v1.0.2 hotfix rollback"
   git tag v1.0.2
   git push origin main --tags
   ```
   GitHub Actions will build, package zips, and upload the new version to Chrome Web Store and AMO.
7. **Expedited Review**: If the broken release causes data loss or site breakage, submit an expedited review request through the Chrome Web Store Developer Dashboard and Mozilla AMO Developer Hub.

---

## 2. Storage Schema and Migration Rollback

The extension persists state to `browser.storage.local` under the keys defined in `docs/ARCHITECTURE.md` section 9. The backup envelope version is tracked by `BACKUP_VERSION = 2` in `src/core/backup.ts`.

### Schema Compatibility Guidelines

- **Additive Changes**: Any new property added to `ScrobbleEvent`, `MediaState`, or settings must be optional and have sensible defaults if absent.
- **Rollback Handling**: If a release modified the structure of persisted keys (`queue`, `history`, `settings`):
  1. The rollback release code must normalize or migrate existing records in `browser.storage.local` during service worker initialization (`src/entrypoints/background.ts`).
  2. The storage wrapper (`src/core/storage.ts`) uses atomic `update()` mutations to prevent race conditions during migration passes.
  3. No rollback script may delete unrecognised keys if they belong to future schema versions.

---

## 3. Data Recovery and Integrity

All scrobble history and connector state reside locally in the user's browser. There is no hosted central database.

### Recovery Strategies

- **User Backup Restoration**:
  Users can import previously exported JSON backups via the Options page (`Backup` tab).
  Version 2 exports portable history only, with no credential or configuration stores. Version 1 files may contain credentials; keep them private and rotate any credentials exposed to others. Import ignores unrelated keys and restores unsent records to history without replay. It validates records, reports skipped/outside-limit counts, and retains the newest 5,000 entries. Keep the original archive and reconnect accounts separately. Historical delivery labels are not account-scoped receipts. Existing IDs retain local delivery flags unchanged on import. CS-092b bounds imports to 25,000 input records, 64 MiB input and 8 MiB serialized retained history; actual available quota may be lower. Keep the original file if import fails. Only one validated 11-character video ID on exact YouTube web/mobile/music watch hosts survives query redaction; other query keys are stripped.
- **Queue Draining Failures**:
  If a release caused scrobbles to become stuck in the queue (`status: 'failed'`), users can manually trigger retry or cancel operations via the Options -> History interface (`src/core/queue.ts` `retryEvent` and `cancelEvent`).
- **Emergency Local Reset**:
  If local state is irreparably corrupted:
  1. Export portable history JSON if possible. Keep private titles and paths out of shared diagnostics.
  2. Use "Clear Storage" in the Options UI or remove and re-add the extension in `chrome://extensions` / `about:debugging`.
  3. Re-import the verified backup JSON.
