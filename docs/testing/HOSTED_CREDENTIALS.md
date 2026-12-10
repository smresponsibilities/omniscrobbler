# Hosted credential and release acceptance

The six-workflow master matrix uses GitHub-hosted runners and does not require personal credentials. Its provider mutations target disposable loopback fixtures. The live provider gate is deliberately separate from routine PR CI and automatic master CI: it runs only by explicit workflow dispatch on master, with the `live-provider-test` environment. Configure this environment to allow master only and, where available, require reviewer approval. Do not expose secrets to PRs, fork code or artifact logs.

## First real-account read checks

Create dedicated, disposable test accounts and approved OAuth app registrations. Use normal authorization; do not supply passwords, session cookies or personal history. Add these environment secrets at Repository Settings > Environments > live-provider-test:

| Secret | Required for |
| --- | --- |
| CI_TRAKT_CLIENT_ID | Trakt approved app registration |
| CI_TRAKT_ACCESS_TOKEN | Trakt dedicated test account |
| CI_ANILIST_ACCESS_TOKEN | AniList dedicated test account |
| CI_ANILIST_EXPECTED_USER_ID | Optional independent AniList account binding |
| CI_TRAKT_EXPECTED_USERNAME | Optional independent Trakt account binding |

Run Actions > Live provider readiness > Run workflow (master), choosing the provider or both. Missing credentials fail as BLOCKED, never PASS. The script makes one authenticated read per provider at a fixed HTTPS origin, rejects redirects, uses a 15-second deadline, and emits only provider name, status and optional HTTP status. No token refresh, user data logging, or mutation. Successful reads establish connectivity and credentials, not the extension's complete interactive OAuth or delivery lifecycle. When an independently obtained expected identity is configured, the probe compares it without logging either identity. MATCH verifies that binding; MISMATCH fails; UNVERIFIED is authentication-only and never authorizes writes. Do not derive the expected identity from the token under test. Rotate expired tokens through the provider's normal authorization flow. No credentials are needed to run mock contract tests.

References: [Trakt OAuth](https://developer.trakt.tv/docs/authentication-oauth), [AniList Viewer query](https://docs.anilist.co/guide/graphql/queries/user), [AniList authentication](https://docs.anilist.co/guide/auth/).

## Later credentials and manual boundaries

SIMKL, MAL, Kitsu, NeoDB, Hardcover, Ryot, KOSync, Last.fm, ListenBrainz and optional sync endpoints require provider-specific test account setup and verified read contracts before adding live cases. Real delivery tests require explicit approval, dedicated test accounts, known fixture media, cleanup/reconciliation and per-provider mutation limits. No live writes are enabled here. Native permission prompts, live websites with access restrictions, real macOS Music Automation consent, physical playback and store reviewer decisions remain distinct acceptance gates; do not work around them.

Store publication is separate from testing. The existing tag workflow reads repository secrets CHROME_EXTENSION_ID, CHROME_CLIENT_ID, CHROME_CLIENT_SECRET, CHROME_REFRESH_TOKEN, AMO_EXTENSION_ID, AMO_JWT_ISSUER, AMO_JWT_SECRET and the non-secret repository variable RELEASE_POLICY_JSON. Confirm current store API registration requirements before configuring them. Do not tag or submit until reviewed. No store credentials are needed for the ordinary six-workflow matrix.

## Branch housekeeping

The temporary Clean verified merged branches workflow has a fixed four-branch allowlist, with exact SHA, protection, open PR dependency and master ancestry checks. It runs when its workflow file first reaches master, or by manual dispatch on master. It never removes unmerged, evidence or Dependabot branches. The [master cleanup run](https://github.com/smresponsibilities/omniscrobbler/actions/runs/48553988785) logged deletion of all four allowlisted tips. A later reviewed change can retire the temporary workflow; the merged #57/#58 branches are not on that allowlist.

## Integration verification

PR #57's first full run failed the Chromium startup check because the empty History view rendered before the asynchronous ledger migration marker was committed. Failure diagnostics already contained the expected marker. The browser test now waits for that exact durable marker with the existing bounded polling helper, without changing the timeout or suppressing failure. The candidate incorporates merged PR #54 from master. Credentialed testing remains opt-in and is not certified until the actual master workflow executes.
