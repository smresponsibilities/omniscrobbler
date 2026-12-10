# Hosted credential and release acceptance

The six-workflow master matrix uses GitHub-hosted runners and does not require personal credentials. Its provider mutations target disposable loopback fixtures. The live provider gate is deliberately separate from routine PR CI and automatic master CI: it runs only by explicit workflow dispatch on master, with the `live-provider-test` environment. Configure this environment to allow master only and, where available, require reviewer approval. Do not expose secrets to PRs, fork code or artifact logs.

## First real-account read checks

Create dedicated, disposable test accounts and approved OAuth app registrations. Use normal authorization; do not supply passwords, session cookies or personal history. Add these environment secrets at Repository Settings > Environments > live-provider-test:

| Secret | Required for |
| --- | --- |
| CI_TRAKT_CLIENT_ID | Trakt approved app registration |
| CI_TRAKT_ACCESS_TOKEN | Trakt dedicated test account |
| CI_ANILIST_ACCESS_TOKEN | AniList dedicated test account |

Run Actions > Live provider readiness > Run workflow (master), choosing the provider or both. Missing credentials fail as BLOCKED, never PASS. The script makes one authenticated read per provider at a fixed HTTPS origin, rejects redirects, uses a 15-second deadline, and emits only provider name, status and optional HTTP status. No token refresh, user data logging, or mutation. Successful reads establish connectivity and credentials, not the extension's complete interactive OAuth or delivery lifecycle. Rotate expired tokens through the provider's normal authorization flow. No credentials are needed to run mock contract tests.

References: [Trakt OAuth](https://developer.trakt.tv/docs/authentication-oauth), [AniList Viewer query](https://docs.anilist.co/guide/graphql/queries/user), [AniList authentication](https://docs.anilist.co/guide/auth/).

## Later credentials and manual boundaries

SIMKL, MAL, Kitsu, NeoDB, Hardcover, Ryot, KOSync, Last.fm, ListenBrainz and optional sync endpoints require provider-specific test account setup and verified read contracts before adding live cases. Real delivery tests require explicit approval, dedicated test accounts, known fixture media, cleanup/reconciliation and per-provider mutation limits. No live writes are enabled here. Native permission prompts, live websites with access restrictions, real macOS Music Automation consent, physical playback and store reviewer decisions remain distinct acceptance gates; do not work around them.

Store publication is separate from testing. The existing tag workflow reads repository secrets CHROME_PUBLISHER_ID, CHROME_EXTENSION_ID, CHROME_CLIENT_ID, CHROME_CLIENT_SECRET, CHROME_REFRESH_TOKEN, AMO_EXTENSION_ID, AMO_JWT_ISSUER, AMO_JWT_SECRET and the non-secret repository variable RELEASE_POLICY_JSON. Confirm current store API registration requirements before configuring them. Do not tag or submit until reviewed. No store credentials are needed for the ordinary six-workflow matrix.

## Branch housekeeping

The temporary Clean verified merged branches workflow has a fixed four-branch allowlist, with exact SHA, protection, open PR dependency and master ancestry checks. It runs when its workflow file first reaches master, or by manual dispatch on master. It never removes unmerged, evidence or Dependabot branches. Review its job output and delete the temporary workflow in a subsequent reviewed change after all four branches are absent.

## Integration verification

PR #57's first full run failed the Chromium startup check because the empty History view rendered before the asynchronous ledger migration marker was committed. Failure diagnostics already contained the expected marker. The browser test now waits for that exact durable marker with the existing bounded polling helper, without changing the timeout or suppressing failure. The candidate incorporates merged PR #54 from master. Credentialed testing remains opt-in and is not certified until the actual master workflow executes.

## Secretless Trakt test contract

Use the [official PKCE guide](https://developer.trakt.tv/docs/pkce) and [app registration guide](https://developer.trakt.tv/docs/create-an-app). New applications do not get a client secret by default; Production access has separate registration and approved HTTPS redirect requirements. Access tokens currently last seven days ([authentication guide](https://developer.trakt.tv/docs/authentication-oauth)). The CI contract helper verifies S256, state, exact HTTPS redirect and single-use verifier without logging or real token exchange. Do not paste the code, verifier or refresh token into Actions logs or artifacts. A deployed callback controlled by the owner and interactive dedicated-account consent remain required for live authorization.

Optional additional read-only readiness selections: MAL uses `CI_MAL_ACCESS_TOKEN` and the [user identity endpoint](https://myanimelist.net/apiconfig/references/api/v2); Hardcover uses `CI_HARDCOVER_API_TOKEN` and the [official GraphQL API](https://api.hardcover.app/). These are opt-in dedicated-account reads, not live delivery. The existing `both` selection retains its original Trakt/AniList meaning. No extra credentials are required for routine CI.

For optional exact account binding, configure the environment secrets CI_TRAKT_EXPECTED_USERNAME, CI_ANILIST_EXPECTED_USER_ID, CI_MAL_EXPECTED_USER_ID or CI_HARDCOVER_EXPECTED_USER_ID. A match emits only identityVerified=true; mismatch fails without printing the account identifier. Without a binding, a PASS still means authenticated connectivity only. Do not use a personal account for mutation tests. Store publication now refuses missing credentials before attaching release files and rehashes the downloaded artifacts against exact-commit evidence.

ListenBrainz read-only token validation is available using CI_LISTENBRAINZ_TOKEN and optional CI_LISTENBRAINZ_EXPECTED_USERNAME; see https://listenbrainz.readthedocs.io/en/latest/users/api/core.html. No listen is submitted.

Release requires current, unexpired CI artifacts and signed GitHub-hosted release attestations bound to the exact tag and source digest. Failed provenance is a release blocker. No store upload has been attempted.

## Dedicated AniList write acceptance (explicit opt-in only)

Create a separately protected environment `live-provider-write-test` with reviewer approval, dedicated account access token, expected numeric user ID and an existing test anime ID (CI_ANILIST_ACCESS_TOKEN, CI_ANILIST_EXPECTED_USER_ID, CI_ANILIST_TEST_MEDIA_ID). Select an entry in CURRENT status at least two episodes short of its total. Dispatch Live AniList delivery and restore on master only with the explicit approval choice. The canary increments progress once, verifies the receipt and readback, then restores the old progress and verifies again. Do not use a personal account; provider activity or timestamps may persist even after progress restoration. Do not edit the test entry concurrently. If manual reconciliation is reported, check the dedicated account manually; never automatically rerun. No credentials are required for routine fixture tests. This is direct API verification, not proof of extension delivery.

## Dedicated WebDAV integration (explicit opt-in)

Create the protected environment `live-sync-test`. Set CI_WEBDAV_COLLECTION to a dedicated writable HTTPS collection ending in a slash; CI_WEBDAV_AUTHORIZATION is the complete Basic or Bearer header. Dispatch Live encrypted synchronization on master with the explicit create-and-delete approval. The test uses the actual production transport and a unique random object, two independent clients, strong conditional writes, rejected stale update and fresh pull. It deletes only its own verified encrypted object with the current strong ETag, and confirms 404 afterward. If a write or cleanup acknowledgement is ambiguous, inspect the dedicated collection manually; no retry-to-green. Do not use a personal data collection. S3 and Gist external integration are still separate gates.

Trakt production adapter now supports secretless S256 PKCE when clientSecret is unset or REPLACE_ME. Register the exact HTTPS redirect returned by browser.identity.getRedirectURL() separately for Chrome and Firefox as applicable. Existing non-placeholder legacy secret retains device flow for existing registrations and fixtures. See https://developer.trakt.tv/docs/pkce and https://developer.trakt.tv/docs/create-an-app. New registrations should not include a client secret. Actual browser-to-Trakt authorization remains a live registration gate.

The read-only provider readiness workflow supports all (all five currently implemented identity probes) and uploads redacted JSONL output. Missing credentials cause a failing check; individual selections remain available.

Trakt live history acceptance uses the same protected live-provider-write-test environment with CI_TRAKT_CLIENT_ID, CI_TRAKT_ACCESS_TOKEN, CI_TRAKT_EXPECTED_USERNAME and CI_TRAKT_TEST_MOVIE_ID. Use an unwatched movie not on the dedicated account watchlist; adding history can modify watchlist/activity even after removal. The workflow verifies one exact event and removes only its safe integer history ID. Any ambiguous result requires manual reconciliation. API contract: https://trakt.docs.apiary.io/reference/sync. No provider network in routine tests.

The full PR label also runs a credential-free public canary against fixed public pages. The tag gate requires stress-contract-evidence in addition to the other certification artifacts. These checks do not authorize live provider writes or store publication.

SIMKL readiness requires CI_SIMKL_CLIENT_ID, CI_SIMKL_ACCESS_TOKEN and CI_SIMKL_EXPECTED_USER_ID in the read-only test environment. The expected response identity is user.ids.simkl; failure or mismatch is redacted and never retried. The all selection now includes six providers. See https://simkl.docs.apiary.io/reference/redirect for the authenticated settings contract.

Release certification requires evidence artifact names ending in the exact GitHub run attempt. If rerunning a release-candidate master workflow, rerun all jobs so every required artifact is produced in the new attempt. Historical first-attempt evidence remains readable only for non-release reporting.

## Current production checklist

See [Production acceptance and owner handoff](PRODUCTION_ACCEPTANCE.md) for the outstanding scope, exact secret names, manual steps and release decision. The older sections above are historical checkpoints. Production configuration preflight is separate from real authentication and store review; it checks presence only and blocks automatic tag publication for placeholder client IDs, embedded client secrets or missing store inputs. No credentials are logged.

Chrome store submissions require `CHROME_PUBLISHER_ID` in addition to the extension ID. The v2 helper submits only a confirmed exact-version upload for staged review; async uploads without exact draft-version evidence stop for manual reconciliation. Private Gist permits encrypted recovery only; do not supply a Gist for writable synchronization. See https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api and https://developer.chrome.com/docs/webstore/using-api.
