# Local-agent E4 release gate

Use the exact release candidate commit from master. No tag, publication, fabricated owner approval, or secret in Git. This runbook is not a record of passed tests.

## Automated checks

Use Node 24 and pnpm 10.6.5 on Linux or WSL for parity with the release workflow (the release script invokes tar and unzip). Use a clean dedicated checkout. Keep evidence and disposable profiles under the ignored .output/e4-evidence directory.

```sh
git fetch origin
git switch master
git pull --ff-only origin master
git status --short
git rev-parse HEAD
node --version
pnpm --version
pnpm install --frozen-lockfile
pnpm lint
pnpm check
pnpm test
pnpm build
pnpm build:firefox
pnpm exec web-ext lint --source-dir .output/firefox-mv3 --output json
pnpm release-verify
```

Stop at any failure. Expected baseline: 1513 tests, zero lint errors and at most three existing Oxlint warnings, zero Svelte errors/warnings, zero web-ext errors and at most one existing Svelte compiler warning. Record exit codes, exact commit, environment, archive hashes, SBOM hashes and lockfile hash from the release evidence. Validate the actual SBOM against the official CycloneDX 1.6 schema independently; do not equate generation or byte parity with schema validation.

For browser loopback parity, reproduce the complete setup and steps from [.github/workflows/cs-097b-browser.yml](../../.github/workflows/cs-097b-browser.yml) and [.github/workflows/trakt-device-probe.yml](../../.github/workflows/trakt-device-probe.yml) in disposable checkouts. These scripts require pinned browser runners, media generation, audio setup and fixture endpoint rewrites; running the final commands alone is insufficient. Expect Chromium 13/13, Firefox 10/10 and Trakt 3/3. Never distribute fixture artifacts; rebuild unmodified production packages for manual tests.

## Manual evidence

Use isolated test accounts, dedicated browser profiles, approved test endpoints and no daily-driver data. Record a pass, fail or blocked result for each case, with scrubbed logs and observed outcomes.

| Gate | Procedure and required evidence |
| --- | --- |
| E4.1 | Interrupt a large multipart export by terminating only the dedicated test browser process tree. Never kill every browser process by name. Reopen the same test profile; verify occurrence/receipt preservation, expired scratch lease cleanup, and fresh export/restore with matching manifest hashes. |
| E4.2 | In Chrome and Firefox, deny, grant and revoke site host access. In Firefox also deny, grant and revoke the separate data-collection categories. Verify the actual Accounts UI, resolver, queued delivery, webhook, optional AI and encrypted sync make no outbound request without applicable permission; revocation does not erase credentials or replay deliveries. |
| E4.3 | Run the exact live canary command and setup in the adapter-canary workflow; log extraction tier and scrubbed output. Check audible tab arbitration against muted previews, reload deduplication, PiP where available and rapid reading progress debounce on authorized sites. |
| E4.4 | With operator-entered test credentials, verify live Trakt, AniList (including reconciliation and conflict), Hardcover, KOSync and Ryot CE. Verify exactly-once receipts where supported, disabled Kitsu and unapproved endpoint rejection. No unsolicited provider writes. |
| E4.5 | Use two fresh profiles and an approved HTTPS sync object (for example a private test Gist). Push a fixture history, pin and triage record. Inspect remote ciphertext for no plaintext; verify wrong passphrase and tampered ciphertext fail without partial writes. Correct pull converges without provider replay. |
| E4.6 | Confirm permanent AMO ID in Developer Hub, actual previous submitted versions, privacy URL, reviewer notes, official SBOM schema validation and owner-reviewed dependency policy tied to the exact lockfile SHA-256. Run the real policy preflight without tagging. |

Firefox Android 142+ is declared but not device-certified. Before selecting Android distribution, test installation, popup/options, permission dialogs, capture, background suspension, reconnect and export on a physical device. Do not claim Android support based on manifest lint alone.

## Policy preflight and release

Inspect scripts/prepare-release-policy.mjs and scripts/supply-chain.mjs. The owner must supply reviewed allowed licenses, explicit advisory waivers (if any), real previous store versions, privacy URL and the exact lockfile hash. Keep the policy and audit evidence outside tracked files. Run pnpm audit --json, reject unavailable/incomplete audit evidence, prepare the reviewed policy using the existing script, then run pnpm release-verify with RELEASE_POLICY_EVIDENCE pointing to that prepared file. Never invent license approvals, version baselines or waivers to obtain a green check.

Write .output/e4-evidence/E4_SIGNOFF_REPORT.md with the exact SHA, runtime versions, all automated results, Chrome/Firefox/AMO source/SBOM/lockfile hashes, manual results and evidence references. Redact tokens, keys, passphrases and private URLs.

Only the owner may approve the final report and configure the reviewed RELEASE_POLICY_JSON repository variable. Tagging v1.0.0 triggers release.yml, which also attempts configured store publishing. Review that workflow and its credentials before pushing a tag; do not tag merely to test provenance. Verify release artifact digests and attestations after an authorized release.
