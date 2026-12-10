# Local-agent E4 release gate

Use the exact owner-selected release candidate commit. For PR #44 verification use its current head on `fix/e4-live-reader-capture`; after an authorized merge, use the exact selected master commit instead. No tag, publication, fabricated owner approval, or secret in Git. This runbook is not a record of passed tests.

## Automated checks

Use Node 24 and pnpm 10.6.5 on Linux or WSL for parity with the release workflow (the release script invokes tar and unzip). Use a clean dedicated checkout. Keep evidence and disposable profiles under the ignored .output/e4-evidence directory.

```sh
git fetch origin
# For PR #44; substitute the explicitly selected master SHA after an authorized merge.
git switch --detach origin/fix/e4-live-reader-capture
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

Stop at any failure. Compare the complete test count and all warnings against the exact candidate's CI logs; the verified PR #44 checkpoint 3fcfe0b passed 2164 tests in 145 files, with zero lint and Svelte errors/warnings. Require zero lint and web-ext errors; document any remaining warnings without weakening checks. Record exit codes, exact commit, environment, archive hashes, SBOM hashes and lockfile hash from the release evidence. Validate the actual SBOM against the official CycloneDX 1.6 schema independently; do not equate generation or byte parity with schema validation.

For browser loopback parity, reproduce the complete setup and steps from [.github/workflows/cs-097b-browser.yml](../../.github/workflows/cs-097b-browser.yml) and [.github/workflows/trakt-device-probe.yml](../../.github/workflows/trakt-device-probe.yml) in disposable checkouts. These scripts require pinned browser runners, media generation, audio setup and fixture endpoint rewrites; running the final commands alone is insufficient. Require every journey declared by the exact candidate, including the trusted session and cross-page lock probes; historical journey counts are not a release gate. Never distribute fixture artifacts; rebuild unmodified production packages for manual tests.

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

### Additional PR #44 music gates

- Two independent Journal views: start one automatic session, attempt manual submission or another automatic/background session to the same provider, and verify no second authorization or write. Different providers remain independent.
- Revoke capture/host/data permission during preflight and restore permission: no silent resumption. Stop while a request is pending; distinguish pre-dispatch cancellation from uncertain remote outcome.
- Interrupt a background stop in a disposable profile: the stop marker blocks all new modes, the UI exposes a recovery action, and explicit stop clears it without replay.
- Verify native content-script denial for session credentials, worker restart retention and full browser exit clearing. Never use a daily-driver account or put credentials in evidence.

## Focused live follow-up after the four local sessions

Use [E4_LIVE_ACCEPTANCE_HANDOFF.md](E4_LIVE_ACCEPTANCE_HANDOFF.md) for the exact preconditions,
step-by-step manual cases and stop conditions. Do not rerun expensive automated gates on a
memory-starved machine just to reproduce already certified results. Rebuild on any source change,
verify the actual installed directory and compare exact-head CI before live testing. A denied
MangaDex permission, zero registrations or browser verification page is an invalid capture test,
not a connector failure. The latest raw evidence at d0e5ff3 confirms precisely those preconditions
were not met. Do not relabel blocked acceptance as a passed or unimplemented feature.
