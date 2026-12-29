# OmniScrobbler release plan and evidence

## Decision

Do not confuse the earlier P0/P1/P2 competitor UI backlog with the full R0–R4 category roadmap.
The latter also contains learning, spoken audio, articles, PDFs and music, followed by optional
desktop and broader interoperability. Finish release reliability and daily-use parity before
advertising any of those categories. This is a source-level reconciliation, not a new live audit.

## Release evidence and next gates

The current engineering line is [PR #80](https://github.com/smresponsibilities/omniscrobbler/pull/80).
This is not a release or a fresh live-provider audit. Earlier #35–#44 and full workflow
receipts elsewhere in this file are historical evidence only; a green older tree cannot
certify its successor.

| Order | Minimum release evidence | Remaining boundary |
| --- | --- | --- |
| R0.1 | Exact packaged first use, current consent, capture, durable local History and restore on the claimed browsers. | Stock Firefox 153 ESR native navigation, Firefox process recovery, and browser-signed upgrade are separate from a local ZIP replacement. |
| R0.2 | Current hosted Linux and signed Windows browser acceptance, reproducible packages, reviewed visual comparisons. | Byte-identical Windows payload passed in E after D's interrupted session. Visual budget is still red, not silently rebased. |
| R0.3 | Separate local-stub delivery controls and approved read-only representative public sources. | An untested live site or real connected account is not certified by fixtures. |
| R0.4 | Reviewer-source reproducibility, store signing, listings and exact hosted store install. | No store publishing or real provider send is authorized by the development checks. |

### Exact first-use and visual evidence

The [same-run visual comparison for `898157c`](https://github.com/smresponsibilities/omniscrobbler/actions/runs/52240790720)
still failed 14 of 34 at the unchanged 0.5% limit: four History layout/manual-entry pairs, four
Preferences retention/backup-preview pairs, four Sites onboarding pairs, and two popup copy
pairs. Image pairs were compared individually rather than approved as a group. Retention,
backup verification, scope disclosure, manual entry and the updated grid are intentional UI
changes; their comparison failures do not count as approved baselines.

The Sites search was also objectively below the initial viewport (859–892 CSS px on the exact
Firefox 162.0.2 ZIP, at 360 × 760 CSS px and 200% browser zoom). First-use instructions are compact
and advanced settings follow the catalog, while the scope preview and native grant remain intact.
The `sites-first-use-reflow` receipt binds the candidate SHA, ZIP and member digest, browser,
first-viewport geometry, 320 px keyboard reflow, focus recovery after native Deny, native one-site Allow and revoke, and local History.
It does not certify Chromium’s hosted pixel comparison, commercial playback or real delivery.

### Current native Firefox acceptance boundary

[Run 52048832510](https://github.com/smresponsibilities/omniscrobbler/actions/runs/52048832510/job/160934767407)
on `59ab530` passed the rendered web-PDF fixture on Firefox 161.0. The following private-window
and Firefox 140 steps stopped at source verification, before browser launch: the previous
test had written Python bytecode into the checkout. The verifier still rejects untracked files.
The current Firefox job prevents those writes and independently checks six fresh installed
journeys on the same exact, stamped ZIP: synthetic PDF visibility and deletion; regular playback
versus actual private-window playback; native Allow → capture → History/Back/Forward →
Revoke with no post-revocation capture; cross-tab History clearing with synthetic delivery
claims; alternate resume after another tab deletes a History source; and Library retirement
after a cross-tab History clear. Back/Forward
uses the modern browser's native document identity and does not certify the separate stock
Firefox 153 ESR floor gate.

On [exact `898157c` Firefox 161](https://github.com/smresponsibilities/omniscrobbler/actions/runs/52240790769/job/161551518664),
the single exact-install step hit its five-minute cap while entering Library link review.
Its final Library, Learning and Sites fixtures did not all get runnable results; the stock
140 failure afterward is separate. The same 30 prior fixtures plus manual draft preservation
now run in two bounded groups in a separate job, without dropping a case or relaxing a
receipt. A failing group cannot hide results from the other. The browser floor remains an
independent required step and their separate candidate digests and artifacts are required.

Manual History does not replace an open editor when a different Add or Edit control is
activated. The existing form retains its title, media fields and original target, announces
the conflict and returns focus to the draft. Only explicit Save or Cancel leaves the editor.
The exact Firefox ZIP journey covers all three competing keyboard transitions, a deliberate
Save and Cancel, add-on disable/enable and local durable readback, with no grants or provider
traffic. Unsaved text is not promised to survive closing the tab or restarting the browser.

[All 31 exact installed Firefox journeys](https://github.com/smresponsibilities/omniscrobbler/actions/runs/52294062936/job/161724427314)
passed on Firefox 161.0 at `e65ee55` in the two separated groups, with the matching
16-member ZIP. The earlier group timeout is resolved. That run's Ubuntu Chromium
developer reload and [Firefox 140 floor](https://github.com/smresponsibilities/omniscrobbler/actions/runs/52294062936/job/161724427694)
are still independent failures, not shortcomings of the completed modern group. The
Windows hosted job passed too; those results certify the tested package only.

Turning off debug URL collection or disabling logging now removes existing page paths
from the browser's session buffer while retaining redacted diagnostics. Re-enabling logging
requires a fresh URL opt-in. A later URL grant cannot bring old paths back, including after
a failed scrub; append, preferences and export use the same lock. The installed
`debug-log-privacy` fixture uses synthetic records and local JSON downloads. It never opens
the fixture URLs or contacts a provider. Files already downloaded cannot be changed.

On [`ec2655e`](https://github.com/smresponsibilities/omniscrobbler/actions/runs/52339708499/job/161879601723),
the separate reviewed-controls lane reached only 41/42: `confirmation-review` failed at
the fixture's IndexedDB seed, before it opened or exercised the popup. The independently
[installed exact-ZIP lane](https://github.com/smresponsibilities/omniscrobbler/actions/runs/52339708499/job/161879602395)
passed all 32 cases. On a disposable Firefox profile, a held native migration lock confirmed
that reading the History URL alone is not readiness. The confirmation and cancellation
fixtures now prove the visible loading state, absence of a committed marker, then a real
migration and ready History before any seeding. They still run every original stale and
fresh control with the same exact ZIP and zero real delivery.

Cleanup rules are an ordered chain, not independent labels. Preferences now rejects
a stale delete, overwrite, toggle, or move against the exact chain the person reviewed.
Review reopens the current order without discarding unsaved text. The preview replaces
a same-name user rule in its stored slot rather than appending it after the old rule;
built-ins remain unchanged. The exact Firefox ZIP fixture uses two native Options
tabs, keyboard actions and an add-on restart, without browsing a fixture title or
creating delivery work.





### Installed flow matrix

These are evidence statuses, not feature claims. Receipt anchors:
**A** = [`1b2bb43` exact member Chromium/Firefox hosted acceptance](https://github.com/smresponsibilities/omniscrobbler/actions/runs/51967208861);
**B** = [`1b2bb43` installed capture and public playback](https://github.com/smresponsibilities/omniscrobbler/actions/runs/51967208805);
**C** = [`1b2bb43` browser journeys with disposable fixture transport](https://github.com/smresponsibilities/omniscrobbler/actions/runs/51967208800);
**D** = [`d5a89be` interrupted Chromium and Firefox acceptance attempt](https://github.com/smresponsibilities/omniscrobbler/actions/runs/51969461565);
**E** = [`7cd90cd` Windows and Ubuntu Chromium passed; stock Firefox 140 failed](https://github.com/smresponsibilities/omniscrobbler/actions/runs/51972099206).
**F** = [`31d2674` Windows, Ubuntu Chromium and Firefox 161 background recovery passed; stock Firefox 140 first playback still failed](https://github.com/smresponsibilities/omniscrobbler/actions/runs/51974171633).
**G** = [`7bc0e63` exact packaged Firefox process recovery passed; stock 140 and two UI checks failed](https://github.com/smresponsibilities/omniscrobbler/actions/runs/51977043031).
**H** = [`ca6ef61` exact-base Firefox 161 controls, background and process recovery passed; stock 140 playback still failed](https://github.com/smresponsibilities/omniscrobbler/actions/runs/51983076515).
**I** = [`453c4ad` Firefox 161 exact ZIP podcast, background and process recovery passed; stock Firefox 140 red](https://github.com/smresponsibilities/omniscrobbler/actions/runs/51985404152).
**J** = [`00546e9` exact package: Ubuntu accepted, Windows browser closed during the Resume screenshot, and stock Firefox 140 could not capture after Allow](https://github.com/smresponsibilities/omniscrobbler/actions/runs/51987854602).
**K** = [`28f0b81` exact package: Ubuntu Chromium and Firefox cross-tab Resume passed](https://github.com/smresponsibilities/omniscrobbler/actions/runs/51989988035).
**L** = [`898157c` signed Windows Chrome 159.0.8154.59 exact runtime member proof](https://github.com/smresponsibilities/omniscrobbler/actions/runs/52240790769/job/161551518736):
16 files, member digest `a0020701d57551864dedc72e9b0bb383109133329dc7592e67d080067e03a92e`.
A–L identify their own checked-out commits; C is not an exact production payload receipt.
The verified Chromium and Firefox member digests were respectively `481a2e5e…` and `7ce3d5c9…`;
matching payload does not make an interrupted run green. Any new commit needs its own receipts.

| Shipped flow | Chromium evidence | Firefox evidence | Explicitly not covered |
| --- | --- | --- | --- |
| Install and first-use local mode; Sites, popup and options keyboard/reflow | PASS A: exact installed assets and light/dark, narrow/wide controls | PASS A: exact production UI and selected controls | Store-signed install/auto-update NOT RUN |
| Site scope preview; enable, Deny/Allow, revoke, repair and regrant | PASS A: exact UI scope; signed Windows owned picker and native Deny/Allow/revoke, no queue; PASS L reran native consent/revoke on exact runtime bytes | PASS A: installed case for native custom-scope Deny/Allow, registration drift, recovery/Forget | Ubuntu pregrant is not a native Chromium prompt |
| Video and reading capture; focus, false starts and local feedback | PASS B: exact installed loopback video; A: synthetic MangaDex capture | PASS B: exact loopback video; A: native Firefox local attention and registration controls | Every supported real streaming/reading service NOT RUN |
| Back/Forward, dedup and stale checkpoint rejection | PASS C: independent fixture journeys only; exact production Chromium native BFCache NOT RUN | PASS local exact ZIP on 162, original checkpoint and no duplicate/deleted-row revival; FAIL J on stock 140: exact registered script parses and fixture plays, but no content startup, heartbeat, or durable start was observed; runtime root not yet proved | Stock 140 needs a passing native legacy-identity receipt; unchanged UI package alone cannot prove it |
| Representative public playback | PASS B: unmodified public MDN page through durable local History and revocation; NOT RUN W3C playback (403/redirect before media) | NOT RUN public playback in this workflow | MDN does not certify a commercial connector, delivery or completion |
| History search, filters, pagination, edit, delete, explicit local-only entry/review | PASS A: production UI controls and durable reloads | PASS A: selected installed History, local entry and occurrence/retry review. `manual-history-draft` is the exact ZIP draft and restart receipt. | Every History action on every browser is not inferred from selected cases |
| Local backups, export, verify, import, restore and rollback | PASS A: corrupt restore preserves the installed ledger; PASS C download/import/large-export paths | PASS A: installed multipart download and before-/during-write rollback controls; PASS C fixture journeys; exact Firefox ZIP synthetic single-file v1/v2 review, cancellation and stale atomic merge. PASS local Firefox 162.0.2: actual native v2 downloads restored both ways between distinct exact packages (same manifest version); preview/cancel, checksum rejection, no duplicate rows or sends | Real user data or distinct store-version backup interchange NOT RUN |
| Local retention, cleanup, exclusions, notification settings and credentials | PASS A: production controls, no secrets in fixture export, invalid writes recover | PASS A: installed retention and blocklist/registration tests in their fixture scopes; `debug-log-privacy` verifies opt-out and local download on the installed ZIP | Private-window capture is not supported; native Firefox and packaged manifest evidence are separate from live site tests. Real secret migration NOT RUN |
| Audio, books, podcasts and feed import/export | PASS E incl. podcast and OPML flows; D previously closed during `podcast-feed-tracking` | Current local exact-ZIP podcast/OPML loopback journey: native consent, preview/one import, GUID-preserving refresh and durable progress. Fully installed audio playback matrix still NOT RUN | Real RSS hosts and authenticated audiobook providers NOT RUN |
| Library, Learning, Journal, Stats and generic import previews | PASS A: exact installed UI controls and fixture imports | PASS A: installed screen/render audit; exact Firefox ZIP checks cross-tab book and audiobook resume changes and Undo. Complete stateful Chromium parity NOT RUN | Live learning/reporting and real libraries NOT RUN |
| Native media observation file import | PASS A: generated Linux MPRIS. PASS L: real local WinRT/GSMTC recorder (22 observations and reconnect), installed Journal import and duplicate review; no delivery | Current local exact Firefox ZIP: synthetic mixed-source JSONL, invalid/duplicate checks, cross-tab Clear/import review and no delivery | Actual Firefox native recorder capture and macOS live player session NOT RUN |
| Configured provider validation, send, denial, retry, cancellation and reconciliation | PASS A for disconnected/local validation; PASS C for loopback transport scenarios, not production network writes | PASS C: loopback transport; exact native Firefox ZIP covers Webhook form data consent, synthetic loopback tests, revocation, and disconnect; A: selected local recovery/review | Live credentials, OAuth and provider send/receipt matrix NOT RUN |
| Encrypted history sync and privacy boundaries | PASS A: UI checks; PASS C: isolated fixture transport | PASS C: fixture round-trip; see the exact installed native data/host consent and revocation receipt in Firefox UI | Live cloud sync and external authority NOT RUN |
| Browser restart, worker termination, upgrade and interrupted restore | PASS C for scripted reload/restart scenarios; independent exact ZIP same-version Linux developer reload required; store version-to-version upgrade NOT RUN | PASS A installed restore interruption and PASS F exact ZIP/native event-page restart; PASS G exact-ZIP browser process-loss recovery for a manual History entry; PASS local 162.0.2 prior-to-new exact package replacement proving the existing permitted player advances the same occurrence and stops after revoke; separate synthetic version upgrade tests that an unrelated feed-only grant does not become capture consent. | Actual prior signed release, signed store auto-update, and signed Windows replacement NOT RUN |
| Visual acceptance | FAIL `898157c`: 14 of 34 same-run base comparisons exceed unchanged budget; reviewed individually, no blanket override | PASS A installed axe/reflow cases; matched whole-screen Firefox baseline NOT RUN | Visual review does not turn the comparator green |
| Store packaging and application review | PASS local deterministic Chromium ZIP and SBOM | PASS local deterministic Firefox ZIP, AMO source rebuild and SBOM | Store-signed installation, review and publication NOT RUN |

In [the exact candidate Windows run](https://github.com/smresponsibilities/omniscrobbler/actions/runs/52002337861/job/160787528311),
signed Chrome consent, cancellation and revoke passed, then the separate Playwright Chromium
context closed during the OPML click; three dependent cases were not run. Ubuntu passed. This
does not prove either a product OPML bug or what closed the Windows browser. The two Windows
journeys now run in separate processes and profiles, and both require success before certification.

The Chromium hosted UI artifact includes `ui-execution.json` with the actual running browser
version, proof of exact runtime-served members, and individual `PASS`, `FAIL` or `NOT RUN` results.
Unrelated assertion failures do not stop independent cases. Losing the browser records the first
affected case and marks the dependent cases `NOT RUN`; trace or profile cleanup cannot replace the
first failure. Firefox pairs its hosted runtime proof with named UI, control and stock-version
receipts. The exact ZIP event-page restart uses Firefox's own developer test shutdown path;
the browser must return a different extension background context while the original player
document and durable occurrence both survive. It is not a browser or signed upgrade test.
The sibling process-loss fixture saves a real local-only entry through installed History, kills
only the kernel-attested disposable Firefox process, and reinstalls the same ZIP into the same
profile. It requires identical History and zero grants, sessions, jobs or receipts. This is
not a signed store update. The independent Linux Chromium case stages both complete exact
ZIP inventories and reloads the fixed unpacked path in the same profile after an explicit Sites
opt-in. It requires a new background worker, the original media document and History occurrence,
new progress, and an effective subsequent revoke. Its initial native host grant is fixture
setup, not a signed permission prompt; the media is synthetic loopback. A hosted receipt is
required before claiming Chromium reload passed. A separate Firefox test loads two different attested Firefox ZIPs
with the same 1.0.0 manifest and ID into one running profile, letting Firefox perform the
temporary package replacement. The old build preserves History and the grant but leaves an
already-open player unobserved. Update recovery reconciles explicit site scopes and primes
only unchanged, available, authorized top frames. It retains the same document and occurrence
through fresh progress, and revoke still stops tracking without deleting prior History. Tests
use a loopback synthetic player; they prove neither a signed store install nor a version bump.
The separate version-transition lane derives an explicitly synthetic 0.9.99 Firefox ZIP
by changing only the version in a byte-verified prior package manifest. It then installs
the unmodified candidate in the same live Firefox process and checks the version in the
native Add-on Manager and the extension runtime. The exact tracking grant and History
occurrence survive the update. A second browser grant from the Journal feed permission
prompt is never promoted to tracking intent or a content registration; both old and new
packages play that untracked local fixture for longer than a full capture poll. Revoking
the explicit tracking grant stops capture without dropping the independent feed permission.
The receipt binds both exact builds, the synthetic predecessor and both native consent
prompts; no RSS request or delivery occurred. Firefox
[temporary installs differ from signed distribution](https://extensionworkshop.com/documentation/develop/temporary-installation-in-firefox/),
so this is not an AMO version-to-version or store auto-update certificate.

If the stock Firefox fixture cannot record its first local watch, it keeps the result failed
and emits only exact-package identity, fixture media/grant booleans, and bounded browser-native
heartbeat/startup/witness counts, script error categories and locations, and whether Gecko can
parse the installed script without executing it. It does not record titles, URLs, IDs or raw messages.
A missing exact receipt is not PASS. Never conflate test transport, real public playback,
native consent and real delivery.

The ordinary Chromium offline capture job now stages all members of the candidate ZIP
before install and verifies the served payload after reopening the same disposable profile.
After the genuine loopback playback creates a Started entry, it withdraws HTTP access and
adds two deliberately synthetic interrupted observations. The old History must be unchanged;
the revoked observation must remain local and only the still-authorized HTTPS control may
queue, with zero attempts or receipts. Certification requires matching staged and installed
package receipts. This is a cold restart of the same package, not a developer reload, signed
update, native consent prompt, live service, or provider-delivery receipt.


History date filters match a manual entry's displayed, saved calendar day even after a timezone
change. Automatically observed activity still uses browser-local timestamp boundaries. One
readonly transaction merges the bounded timestamp query with the reserved manual-ID range using
the existing page cursor and page limit, without widening into unrelated capture history or
altering the ledger schema. The exact installed Firefox 360 CSS-pixel fixture exercises the
ported day and one-sided ranges with synthetic occurrences and no provider work.

The exact installed Firefox blocklist check uses two Preferences tabs. Editing titles cannot
undo a site block just saved in the other tab. If both editors change the same list differently,
neither list is written by the stale Save and the unsaved draft remains visible. After reloading,
an explicit removal still works. The candidate test checks archive and served member bytes and
uses synthetic site names without opening those sites or contacting providers.

The exact installed Firefox Library check proves that saving a rating from an older title form
does not bring back a private note deleted in another tab. Undo refuses to replace a different
saved version of the details. Undo after a current Save, Delete or Clear restores only the expected
details. These undo snapshots remain plain browser-cloneable records. The fixture uses local
synthetic notes, native confirmations, and no provider traffic.

A separate exact Firefox ZIP journey clears History from its real confirmation while Library
has an open title list and two title editors. Captured-only headings, resume links, and linked
actions retire without replacing unsaved form text. Independently saved personal details stay
editable; a draft for a deleted capture cannot recreate the title by saving. Refresh remains
explicit, with no media navigation, host grants, provider delivery, or changes to personal
storage.

When the ledger cannot open, Accounts reports delivery status as unavailable, not as zero
deliveries. It pauses connection, editing and transmission controls but still lets the person
remove credentials from this browser without contacting a provider. The exact Firefox recovery
check uses a cold synthetic legacy profile with an unreviewed queue. It verifies removal of a
Webhook configuration and expired Simkl credentials/attempt, an unchanged migration fence and
original queue, and a separate fresh profile with normal Connect controls.

Continue counts only items whose source can be reopened; the existing 12 links and 200-record
lookback are unchanged. In the exact Firefox cold-upgrade fixture, newer linkless legacy starts
do not crowd out two usable links with the expected resume timestamp. All 17 History records
are retained, and a newer completion still supersedes an older start for the same source.
The test inspects the links without opening their destinations.

Stats distinguishes a pending ledger read, an unavailable result and a genuinely empty
History. An existing completed snapshot is labeled as such during refresh. The exact Firefox
fixture holds a real overlapping IndexedDB read, aborts a later real read, and verifies keyboard
Retry restores actual counts without changing any History or delivery. Only a successful
fixture read after clearing all synthetic records presents the empty state.

If an upgrade encounters legacy queued rows without confirmed destinations, migration still
fails closed. History now offers an explicit local recovery download from only the old History
and queue snapshots, stripping live delivery intent, credentials, settings and provider jobs.
The in-place upgrade remains paused and its original data unchanged. Review and restore the
History-only v2 file in a separate profile before touching the old one. The exact installed
Firefox fixture cold-starts after a synthetic predecessor and validates the real download and
fresh-profile restore; this is not a signed store upgrade or live account migration.

Portable History JSON, NDJSON, CSV and restorable backups share the same reviewed URL identity
allowlist. They preserve single unambiguous YouTube and Webtoons identity parameters without
retaining credentials, other query keys or fragments. Restore review counts nonportable IDs as
skipped rather than accepting a row that cannot later be backed up. Analytical exports never
replace code points in IDs, since rewriting a key can collide with another occurrence. The
installed Firefox exact-package test uses synthetic files and local downloads, then restores the
checked restorable archive in an independent profile. It never opens the media URLs or queues a send.

The three offline viewing imports (Netflix, Prime Video and YouTube) keep previews as plain
browser-storable records. Each import and clear compares the exact reviewed source rows under the
same cross-tab storage lock as retention. A stale preview cannot restore entries cleared elsewhere,
and a stale clear cannot delete unseen newer activity even if the row count is unchanged. This is
verified with synthetic exports in the installed Firefox ZIP, not authenticated provider data.

The installed Journal import now accepts the direct anime and manga row layout described by
[the MAL exporter format analysis](https://github.com/meta-monad/mal-export-for-anilist/blob/main/mal-standard.md),
including the download's `.xml.gz` wrapper. It keeps the 2 MiB limit after decompression and never
reads accounts or transmits the file. An exact Firefox ZIP reproduced the old empty preview for a
valid-shaped anime row and loss of a second tab's status edit on rollback. The newer browser test
uses synthetic provider-shaped exports and checks that a changed result must be reviewed again,
that rollback preserves later edits, and that untouched local imports are still reversible. It is
not an authenticated export or provider-delivery receipt.

The [previous approved one-off](https://github.com/smresponsibilities/omniscrobbler/actions/runs/51930921060)
matched all 16 installed Chromium members but failed two UI fixtures. It was not replayed.
The subsequent ordinary run A is newer exact evidence and preserves the one-off result.

## R0: release blockers and correctness

### Site permission and active tracking

Site consent commits the native host grant, exact registration and explicit local intent
before best-effort startup on already-open tabs. A stalled renderer must not keep the
permission-change lock, block another tab, or delay a user's Revoke action. Deferred priming
rechecks the enumerated exact URL and current grant/intent; admission still happens in the
content and background guards. The installed first-use playback test plays the silent
fixture before Allow (zero durable activity), verifies capture on the same document after
Allow, then navigates to a new page that still requires native registered-script startup.
The Firefox navigation fixture also revokes the real host through Settings, plays a new
eligible page, and requires unchanged History and no new checkpoint or delivery. The stock
Firefox 153 ESR floor is not certified until the exact fixture passes these consent boundaries.

The installed podcast fixture exposed a Firefox permission bug on a non-default feed port:
native Allow acknowledged the port-bearing pattern, but fetch was still blocked. Request the
browser's exact scheme and host pattern on Firefox (without the port). Chromium retains
its narrower port constraint and both browsers use the full original feed URL for the fetch. The permission neither adds a tracked site nor
creates a content registration. The loopback OPML receipt additionally proves preview does
not fetch, import only touches the confirmed new endpoint, and refresh preserves progress.

An ordinary public feed can use CORS on an explicit Add or Import, but it cannot
override a browser denial or a later revocation after explicit feed-host approval.
The decision is exact to the browser's host scope. OPML preserves blocked rows and
offers a separate native host approval action that reads nothing by itself. Revoking
during Refresh also prevents the waiting local commit without erasing prior progress.
The installed Firefox fixture proves these boundaries and a fresh Add/Import recovery
using only local synthetic RSS; no capture consent, provider credentials or delivery.

Podcast progress backup now also separates the portable JSON limit (4 MiB) from the
durable data limit (unchanged at 1 MiB). Earlier pretty-printed exports of large valid
collections could be downloaded but not restored. The exact installed Firefox fixture
downloads the actual native file and restores all feed and episode identities, resume
positions, listened ranges and finished status into a separate disposable profile.
Preview and Cancel do not write; a stale confirmation cannot replace a competing
restore; excess file or durable size and unexpected fields fail closed. No site grants,
tracking, History, provider jobs or delivery are involved.

Journal backup and restore uses two independent limits: 2 MiB for portable JSON text,
including formatting, and the unchanged 1 MiB for validated Journal data. Own exports
near the storage limit can be restored without stripping notes, session IDs or edition
references. Optional collections omitted from an export remain optional; explicit null
collections are rejected rather than silently discarded. Preview reports counts, not
private note text. The exact installed Firefox fixture downloads a full backup, restores
it in another profile and checks private-by-default export, Cancel, a concurrent edit,
corrupt input and an over-budget stored payload. No host access or delivery is involved.

Journal work edits compare changed fields against the form the user opened. A title
edit cannot resurrect a private note deleted in another tab. A conflicting draft stays
visible; Undo restores only fields changed by its own edit and refuses newer changes.
Undo Add protects edited works, and Undo Status protects newer choices. Delete compares
the work and its actual linked records before committing. A newly logged session is
not deleted from an older view, and Undo remains available after the last work is gone.
The exact installed Firefox fixture exercises both tabs and verifies reload persistence
without any access grants or delivery.

The installed Firefox native-observation fixture replays synthetic MPRIS/GSMTC JSONL. It
keeps preview read-only, rejects mixed valid/browser-player files and treats existing rows
as duplicates. Import and Clear now compare the complete reviewed records inside the storage
lock: a different tab's import or cleanup invalidates the pending confirmation. The user
can review again without risking data loss or restoring a cleared recording from a stale
preview. The receipt attests unchanged source files, separate manual History, and no
provider jobs, permissions or receipts; it is not an operating-system recorder test.

Resume forms and Undo operate on the bookmark revision the user edited. The Journal lock
rejects stale cross-tab updates before writing either an audiobook chapter or its seconds.
The exact Firefox ZIP journey creates both editions through Journal, rejects stale reading
edits and Undo, checks the newer audiobook pair survives stale Undo, and proves fresh Undo
still works. Undo snapshots stay plain so the browser can store them without cloning UI
proxies. Reload keeps the newer positions. No session, site grant or provider job is created.

Single-file backup selection now validates a bounded portable file without writing History.
Confirming checks only the reviewed occurrence IDs in the same transaction as insertion. A second
context adding or deleting one of those IDs invalidates the entire restore; review the file again.
A matching local row is never replaced. The unmodified Firefox ZIP journey covers synthetic v1 and
v2 files, cancel, invalid JSON, competing restore tabs, and duplicate-only review with no provider
work or credentials. It does not certify sign-in, store upgrade or real user backups. The separate Chromium journey finds the
restored old occurrence through History title search: its original date intentionally places it
beyond the seeded newest page, so absence on page one is not evidence that the restore failed.

Webhook setup checks the endpoint and headers before requesting optional Firefox data access.
The exact Firefox ZIP test uses native Allow/Deny and browser permission revocation. Only
explicit Test clicks can send a synthetic POST, only to the test's loopback URL. Saving,
disconnecting, invalid drafts and denied consent do not send. Disconnect also closes the
editor and discards its in-memory URL and headers. A non-2xx result is not retried and redirects
are not followed. The test neither records History nor places a delivery in
the queue; it is not an authenticated provider test.

Encrypted History on Firefox now separately requests browser data permission for credentials,
source URLs, titles and activity before synchronization can be invoked. Read-only Gist import
requests credential consent only; it does not upload a history object. Allowing data access
does not prompt for the endpoint or send anything. The user must separately invoke sync;
the transport checks current data and host permission before each HTTP request, including
a conditional write. The exact installed fixture exercises both native decisions and
revocation with the host still granted. A closed proxy proves that only an authorized
request reaches the transport, and forwards nothing; live WebDAV/S3/Gist remain unverified.
This is separate from the patched two-profile loopback round-trip.

In-flight automatic catalog resolution and popup Search are separate gate cases. If the
user switches the origin to **Local only**, automatic completion keeps the already
captured row without another catalog request, late metadata, or a delivery job.
The completion test uses the installed Plex connector on silent synthetic loopback
playback, an actual Firefox tracking grant, and keyboard Save in Sites while the first
catalog connection is held. A distinct later occurrence proves both catalog paths
remain reachable after deliberately removing the policy. The closed proxy never
forwards, and the disposable account state is synthetic. A request already sent
cannot be recalled; neither case certifies live Plex or real provider credentials.

Opt-in **Publish now playing** respects Local only before any lookup. It searches only
connected destinations individually enabled for now playing and allowed for that origin.
There is no fallback to a non-opted-in provider or external ranking. Before a status request,
retry or token refresh, the extension rechecks site access, data consent, the occurrence and
the account originally selected. It cannot undo a request already issued. The installed
Firefox fixture uses native tracking Allow and keyboard opt-in; two different silent Plex
fixtures distinguish a preserved private Started row from the permitted Trakt lookup.
Its proxy does not forward, so this is not proof of a live now-playing status or delivery.

A title or site exclusion saved while a sample waits must win over that sample. The worker
rereads current exclusion and not-media policy before attribution and at the guarded local
writer, after its [Web Lock](https://developer.mozilla.org/en-US/docs/Web/API/Web_Locks_API)
wait. Journal, lesson and music capture share this check; a late exclusion also prevents the
advisory site-activity stamp and new capture notice. This does not delete previously accepted
History or recall a request already sent to a service. Installed Firefox
`E2_JOURNEY=blocklist-pending` proves the guard with generated silent loopback video, a real
native host grant, and a title exclusion saved from a second extension context while the
session writer waits. Removing the exclusion without reloading or asking again permits a fresh
local observation; no provider send is part of this journey.

The Sites list and popup require all three independently: a user-enabled site, an installed
content-script registration and current browser host permission. A failed multi-site registration
leaves no new sites enabled and rolls back scripts it successfully staged. A host grant already
accepted by the browser is not silently withdrawn on this failure, but does not authorize capture
without the explicit site entry. Disabling a site or removing its browser permission disarms it,
clears in-progress state for URLs that lose their final authorizing scope, and keeps History.
Granting a reported revoked host again does not enable tracking; use the explicit Sites action.
The worker honors the actual [permission-removal event](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/permissions/onRemoved),
not merely the next permission read. [Unregistering a script does not unload an already injected script](https://developer.chrome.com/docs/extensions/reference/api/scripting),
so the background still checks current authorization before accepting samples.

The local installed Firefox `E2_JOURNEY=video-permission` browser journey uses silent loopback
media and a fixture-only grant, then exercises the actual browser permission-removal event and
checks that regrant alone does not capture or send. This does not certify the native permission
prompt, a live streaming service, or a connected provider account.

A background restart may recover a completed, interrupted capture only while its source
is still tracked. If the browser grant or the corresponding tracking intent was withdrawn,
keep the existing History row local and clear its outstanding destination selection. Do not
restart provider lookup or create a new job merely because the browser restored a grant.
Startup repairs registrations for still-approved sites before deciding whether their
pending captures can resume. Committed jobs and previous delivery receipts are not rewritten. The exact Firefox ZIP
restart fixture removes one native host grant, independently regrants it without tracking
intent, and restarts the real background page. The untracked source stays local; only a
separately tracked synthetic control recovers to the queue, with no provider calls or receipts.

The capture worker rechecks the browser's installed registration alongside current site intent
and permission, including at History admission. A narrower incidental host grant cannot stand in
for an enabled wildcard registration. Sites shows **Repair tracking** when consent still exists
but the browser lost the registration; this button never requests permission. It is separate
from **Restore access** after an actual browser permission removal. Installed Firefox
`E2_JOURNEY=video-registration` removes a native registration while a granted loopback video
tab remains open. The obsolete script must not add a History row, update activity or show a
new Tracking notice. A keyboard repair restores tracking on that same document without a
new prompt. The journey uses synthetic media, not a live site or connected provider.

Tracked Sites and access recovery show the exact browser scope rather than just the host.
HTTP, HTTPS and wildcard permissions that share a domain remain distinguishable, and the scope
wraps at narrow widths without hiding the exact Revoke target. After keyboard revocation,
focus returns to the non-destructive list disclosure or website field. The installed Firefox
custom-site journey uses native Deny/Allow on a reserved synthetic host and checks that revoking
its HTTP scope preserves the separate HTTPS grant, script and intent. At 320 CSS pixels, the
catalog's category titles and access counts occupy separate lines. No actual site is visited.

A dynamic registration ID is only a label. The worker and Sites also require the actual
[registered definition](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/scripting/RegisteredContentScript)
to use the exact scope and shipped script, without extra paths, frames or injection-world changes.
An outdated or mismatched definition is not authorization while its ID remains present.
Repair replaces it after checking the existing grant, removes uncovered stale session
checkpoints, and does not re-request permission or remove History. Installed Firefox
`E2_JOURNEY=video-registration-drift` keeps the existing injected page running but gives its native
registration the same ID and an exclude rule matching the whole site. The old build took a
new recording; the corrected build refuses it until the user repairs the definition.

**Forget** in access recovery dismisses only the lost-access suggestion. It never revokes a
permission returned independently or changes explicit tracking intent. **Revoke** remains an
explicit permission action for a tracked site. Installed Firefox
`E2_JOURNEY=site-recovery-forget` covers native host Allow, real revocation, an independent
test-profile regrant, and keyboard dismissal without revoking that grant or silently enabling
tracking after reload.

First-use popup and Sites UI distinguish pending/failed reads, a genuinely empty setup, an
already configured profile on a different tab, and an enabled tab waiting for activity. The
Sites instructions explain the browser prompt, recovery, and no-account local history without
promising the already-open page can always be injected. Installed Firefox
`E2_JOURNEY=first-use` exercises popup keyboard navigation, activating and revoking a test
site, and the already-open popup updating without reload. A pre-granted disposable permission
is the setup seam; native permission consent and the toolbar chrome are not measured here.

Video intake now rejects layout-preserving previews hidden by CSS visibility, opacity or skipped
rendering. The generic connector and connector discovery share the rendered-player check with
explicit custom selectors. It uses [browser rendering evidence](https://developer.mozilla.org/en-US/docs/Web/API/Element/checkVisibility),
not pixel/viewport or compositor-occlusion inference. Where supported, Picture-in-Picture priority
comes only from the [same selected media element](https://developer.mozilla.org/en-US/docs/Web/API/Document/pictureInPictureElement),
not an unrelated player in the same document. No new host permissions or video network requests
are required.

Installed Firefox `E2_JOURNEY=video-rendered` exercises the browser's own host permission prompt
with WebDriver keyboard input before playing generated loopback media. Deny must leave no
permission, script or intent. Allow followed by real decoding must ignore three CSS-hidden
previews and record only the displayed feature. A real Firefox add-on disable/enable plus page
reload must resume active progress on the same occurrence. No provider jobs or receipts are
written. This is headless Firefox browser-UI evidence, not OS/desktop-specific, Chromium worker
termination, live streaming or
native Picture-in-Picture certification.

A [selected tab is not necessarily in a focused browser window](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/tabs/Tab).
Silent video starts and updates require a fresh native window snapshot that contains that exact
selected tab and is actually focused. Unmuted browser-reported audio and the selected player's
Picture-in-Picture remain independent background signals. A tab explicitly muted in the browser
cannot use the audio exception. The ledger rechecks attention before session and History writes;
a known silent unfocused interval does not contribute to watched time on return. Existing local
rows stay untouched while a silent, unfocused sample is suppressed.

Installed Firefox `E2_JOURNEY=video-focus` opens two real windows against generated local video:
only the foreground action starts History, a second blur preserves the row and adds no watch time,
and refocusing resumes the same occurrence. Background audio, mute, PiP and the final commit race
also have targeted logic tests; these are not native PiP or live-site proof.

The page now presents ordinary tracking only after a [versioned background acknowledgement](https://developer.chrome.com/docs/extensions/develop/concepts/messaging)
for a committed, still-authorized occurrence. In-flight requests, rejected acknowledgements and
old-route or out-of-order replies cannot present unconfirmed activity, and a delayed reply from before a site revocation cannot start a new notice. Sites
shows **last recorded activity** from the worker's accepted-capture stamp, not a content-script
extractor read. Historical `lastRead` values are not reclassified as captures. Explicit learning,
music and long-form pilots keep their own presentation surfaces, not generic History notices.

Chapter observations require the same native focused-window proof, including a fresh exact tab
URL at both intake and the local write. Audio and PiP do not make background reading eligible.
A [native window focus change](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/windows/onFocusChanged),
[tab activation](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/tabs/onActivated),
or worker restart interrupts dwell even if the page emits no sample during the gap. Paused reader
samples cannot contribute page coverage or update the visible History checkpoint. The existing
chapter-specific occurrence ID and two-page/quiet-window rules remain in force.

Installed Firefox `E2_JOURNEY=reader-focus` opens two real browser windows with native permission
and a synthetic local reader. A selected but unfocused reader cannot start History or expose
tracking feedback. A page turn while unfocused cannot update the existing row, page coverage or
last activity. Refocusing restores the same occurrence without crediting the gap or the hidden
page. This is not a live reader/provider acceptance receipt.

A nonempty reader layout is not proof of rendered chapter content. Generic and custom
chapter readers use the browser's [rendered visibility check](https://developer.mozilla.org/en-US/docs/Web/API/Element/checkVisibility)
before accepting page geometry. Explicit article Journal capture and the connector preview
use the same visibility condition. The installed Firefox `E2_JOURNEY=reader-rendered` keeps
one focused synthetic reader tab open and confirms that transparent, visibility-hidden and horizontally offscreen
surfaces do not create History or activity; rendering that same chapter starts one local row.

On completion, the page identifies what the worker committed: **Saved on this device**,
**Needs review in History** or **Queued to send**. A pending resolver is not a local-save or
delivery receipt. Only a queued item with a persisted undo deadline displays a delivery countdown;
a locally saved or review-required item has no sending controls. Firefox's
`E2_JOURNEY=video-local-completion` checks this with browser-native consent, generated video and
real History in a disposable profile; it does not connect or write to a provider.

Sites treats changing existing automatic routing as a reviewed action. A new policy
cannot replace an existing exact origin. Editing or removing an existing policy checks
the shown rule inside the same storage lock as the write. A stale dwell edit or stale
Remove button can no longer replace a newer Local only choice with inherited delivery.
The installed exact Firefox ZIP checks both races, create-only behavior, draft retention,
intentional changes after fresh review, and isolation of another port. No site is visited,
no permission granted, and no provider connected or contacted.

Popup title searches now recheck the exact pending record, title/site blocks, data
consent and current destination eligibility before each metadata lookup and before
showing its result. A failed first lookup cannot authorize a second after the user
switches the site to Local only. The installed Firefox ZIP uses actual popup and Sites
controls, synthetic credentials and a closed local proxy that never forwards traffic:
after saving Local only during the first CONNECT, the second CONNECT is not attempted.
Removing the policy and explicitly searching again reaches both positive controls.
No real provider or account was contacted, and nothing was queued.

The separate popup **Confirm and continue** now persists a plain reviewed candidate,
not a reactive UI object. The old installed Firefox ZIP reported `DataCloneError`
before saving; a direct synthetic ledger case separately proved the underlying stale
route could queue once past serialization. Final confirmation uses the same site-policy
lock as Sites and the ledger checks the exact reviewed row. If a route narrows during
the connection read, the match is kept locally without a new job or retargeted account.
An edited occurrence must be reviewed again. Downloaded or historical rows are not
silently sent. History targeted retry, occurrence-wide ledger retry, and the uncertain
single-retry path also check current routing without consuming a blocked receipt.
The installed test pauses only a real popup storage read while another Sites page saves
Local only, then checks deliberately allowed confirmation and History retry on a
disposable account. No proxy forwarding or provider sends occur.

In Preferences, saving completion thresholds compares only fields the user edited with
the saved values, under the shared [Web Lock](https://developer.mozilla.org/en-US/docs/Web/API/Web_Locks_API).
A video edit no longer shortens a reading dwell saved in a different tab or rounds an
untouched threshold. Conflicting edits do not partially write; the draft stays visible
until revised or the user explicitly reloads the saved form. The exact Firefox ZIP
uses keyboard actions across two Preferences tabs to verify the persisted policy and
its recovery. It grants no host permissions, captures no media, and queues no deliveries.

Local music cleanup in Journal confirms the displayed listen count and rechecks that
exact list under the existing capture storage lock. A new or changed observation before
commit invalidates confirmation; review the newer list before deleting. The installed
Firefox ZIP fixture uses a native confirmation and a competing test-tab write under the
real lock. It preserves both observed rows on conflict or cancel, then clears the
freshly reviewed rows without touching imported history or turning capture on. This is
synthetic local storage evidence, not actual music playback or provider delivery.

### Local History storage and retention

Preferences → **Local History storage and cleanup** shows the full ledger row count and
the optional [extension-origin storage estimate](https://developer.mozilla.org/en-US/docs/Web/API/StorageManager/estimate).
The estimate covers the browser's reported origin, not a per-table measurement or a guarantee of free space.
An explicit cutoff preview shows the exact titles, dates and count of up to 100 old local completions
or manual entries. Captures use UTC; manual entries keep their typed calendar date. No automatic
expiry applies. The cutoff itself is kept. Preview byte counts describe selected JSON only, not
physical bytes reclaimed. Export a backup first if needed.

A single native [IndexedDB transaction](https://developer.mozilla.org/en-US/docs/Web/API/IDBTransaction)
rechecks each reviewed row and its actual jobs, live and archived delivery receipts, active/resume
checkpoints, edits/revisions and review receipts. A changed row aborts the whole batch. Unreviewed
new rows, Started and resolution-pending rows, canonical MangaDex matching witnesses, and anything
with delivery evidence or intent are untouched. No provider calls, import/Journal deletions, or
remote deletion are performed. The installed Firefox `E2_JOURNEY=history-retention` checks the
real preferences UI, a stale preview across two extension documents, and precise deletion against
a synthetic disposable profile; it is not a quota-pressure or live/provider test.

Single-file backup restore treats a quota failure as an atomic abort: no new rows, no sends,
and the original backup is still needed. Firefox can leave an otherwise readable ledger
connection unable to write after reclaiming space. After the browser completes a quota abort,
discard only that cached connection; never retry the refused import. The next explicitly
reviewed restore opens a fresh connection. The local exact Firefox ZIP fixture reduces only
the disposable profile's native quota, keeps an existing manual row, exhausts capacity with
its own separate test database, and checks that reclaiming that test space permits 1,800
reviewed rows in the same Options document. A reload checks their persistence. This is not a
real-user-data, browser-wide eviction, Chromium, or provider-delivery test.

History's **Delete all…** confirms a fixed count of all entries, even when a filter is active.
Opening the review writes nothing. Clearing rechecks that review and the absence of in-progress
delivery claims inside the same [IndexedDB transaction](https://developer.mozilla.org/en-US/docs/Web/API/IDBTransaction)
that removes local History and delivery metadata. A new entry, same-count edit or delivery change
invalidates confirmation; unrelated playback-only checkpoint updates do not. The user must review
again, and a delivery already in flight must finish or recover first. The inline confirmation
starts focus on Cancel and makes no remote delete request. The exact Firefox ZIP journey
`history-clear-confirmation` uses two real History tabs, the manual entry form, and synthetic
delivery records. It rejects stale review, preserves a claim acquired after review, disables
confirmation while a claim is active, and then removes exactly the reviewed local entries with a
filter still active. It preserves unrelated state and ends with zero queue rows or delivery
receipts. The browser never contacts a provider; the claim transitions are local fixtures.

A single non-manual History delete now uses the same safety boundary for its own row.
The active delivery claim is checked in IndexedDB, not inferred from a possibly stale
badge. A newer occurrence or delivery result must be viewed before the user can delete
it. A fresh delete removes only that local occurrence and its evidence, closes its
playback checkpoint, and leaves unrelated claims, receipts and checkpoints untouched.
The installed exact Firefox ZIP journey reproduced the old claim loss and verifies
the guarded keyboard action across two real History tabs. Delivery records are synthetic;
no account or provider is contacted.

History's position and local title/type editors bind their Save to the reviewed row,
pending jobs, and live and archived delivery receipts, using one transaction. A
different position, retry attempt, account, or receipt invalidates the edit; the
user keeps the draft and can read the current position/title and explicitly Save
again. Changes to unrelated occurrences do not block the edit. The popup's
position buttons use the same protection and reject a position that no longer
matches what the user saw. Exact Firefox uses two real History tabs to keep
episode 6 from a stale episode 4 draft, then explicitly applies the reviewed draft;
the original account, a different mapped occurrence, and the provider identity are
preserved. The same fixture verifies stale and fresh local title edits. Jobs are
synthetic, future-dated and removed; there are no receipts or provider sends.

History distinguishes a pending read, a failed read, and a confirmed empty result. A
new filter or page hides previous results and row actions while the ledger reads that
scope. A failed read can be retried with the same filter. The results summary announces
loading without interrupting typing; pagination and retry move keyboard focus back to
the History heading. Existing local entries and delivery state are not changed by a
read or its failure. The installed Firefox `E2_JOURNEY=history-query` fixture holds a
real overlapping IndexedDB transaction, issues successive keyboard filters, forces a
read abort, and verifies retry, pagination, and the actual empty-filter state. It uses
synthetic local records, not a live site or connected provider.

## R1: daily-use engineering remaining

| Slice | Current baseline | Next concrete implementation |
| --- | --- | --- |
| R1-A identity | Exact pins, regex cleanup, episode-range rules and one-off edits | Per-destination episode mapping with conflict preview; work/edition/ISBN separation; preserve raw unit |
| R1-B local journal actions | Manual add/edit/backup, short manual-delete undo, History edit/delete, block, cancel, retries | Bulk preview and safe reversal across multiple entries; never auto-send |
| R1-C resume | Source URL, YouTube/Vimeo/Twitch timestamp links | Source-specific resume adapters, explicit alternate-source mapping, reading bookmarks |
| R1-D provider lifecycle | Completion queue and receipts | Separate explicit Now Playing/remote progress contract, single completion authority, uncertain outcome handling |
| R1-E library | Local tags, ratings, notes, favourites, dates | Stable work IDs across changing provider-ID sets, user status/wishlist, manual edges, selective export |
| R1-F discovery | Explicit AniList schedule lookup | Opt-in bounded polling by confirmed ID, release notifications, chapter-source discovery and stale/rate-limit rules |
| R1-G connector authoring | Catalog, templates, diagnostics | Guided connector wizard, selector test/preview, safe fixture export, per-site thresholds/routing |
| R1-H interoperability | Backup, Netflix, Prime Video and YouTube imports | Additional documented export formats, tracker import dry-run and rollback, CSV/JSONL |
| R1-I interface | Filters, library, theme, digests, skip link, trusted keyboard and pointer title review + dismiss in real Firefox container fullscreen (exact ZIP and synthetic loopback) | Raw-video fullscreen overlays and native PiP not verified; accessibility, localization, 200% zoom, all loading/error/empty states |
| R1-J account features | Local rating/favourite | Explicit provider-specific rating/favourite operations with independent receipts and no silent upload |

History's **Add manual entry** records a completed item without a site URL, account or provider
match. Its calendar date is preserved in local backups, and repeating one submission or restoring
the same backup does not create a second occurrence. A separately entered rewatch or reread stays
separate. Manual rows can be edited or deleted from History. A manual deletion can be undone
for 10 seconds in the same open History tab, only while the ledger remains unchanged. The
temporary undo record is not saved or synchronized; reload, expiry, another History write or a
clear-all action cannot resurrect a row. Manual entries never enter delivery, backfill
or encrypted History sync. Explicit local backups and exports can include them. The installed
Firefox `E2_JOURNEY=manual-history` verifies keyboard add and edit, a leap day, a fractional
chapter, reload persistence, and no host permission, sessions or delivery writes. Cancel and Save
return focus to the edited item rather than the top of History. If an edit no longer matches the
view, focus returns to its search input. The same keyboard journey checks that all six labeled
filters reflow at 320 and 360 CSS pixels on Firefox, and that row actions cannot squeeze the title
into an unreadable column. This does not approve the wider visual baseline.

Global episode rules adjust the local unit before destination resolution. A destination-only
rule instead pins one exact provider series ID and freezes that destination's number at queue
time without replacing raw History. History's **Review episode delivery** panel states the number
or reason for every saved destination, using the same evaluator as the queue. It does not grant
permissions, connect accounts, save aliases or send. Popup confirmation recomputes permissions,
routing, accounts and the reviewed numbers. A changed or disconnected destination is not silently
dropped or rebound. An ambiguous or fractional input is held rather than rounded. This matches
the whole-number fields used by the current [AniList](https://docs.anilist.co/reference/mutation)
adapter; it is not universal episode parity across [Simkl](https://api.simkl.org/guides/sync)
or [Trakt](https://developer.trakt.tv/docs/standard-media-objects) catalogs. History leaves
already mapped or identity-bound backfill jobs untouched during position edits; an unchanged
submission does not renew undo. An ordinary queued edit or an explicit retry keeps the account
binding recorded on the original job or failed receipt, never the currently selected account.

History **Review delivery retries** checks one saved occurrence and its receipts without writing.
Select one failed destination to queue it for its original account and exact episode mapping.
A single [IndexedDB transaction](https://developer.mozilla.org/en-US/docs/Web/API/IDBTransaction)
rechecks the selected receipt and capture identity. A stale review queues nothing; other jobs,
successful receipts and uncertain outcomes are unchanged. This button does not force a global
sync or bypass account, consent and rate checks. The existing queue check handles dispatch.
Only new account-bound ordinary terminal failures carry explicit retry provenance; older,
backfill and uncertain-triage retry receipts are held rather than replayed with guessed scope.
Uncertain outcomes remain in Accounts for explicit review. The installed Firefox
`E2_JOURNEY=history-destination-retry` uses disconnected synthetic destinations and checks
that selecting one service never requeues a second service or rewrites its receipt.


Installed Firefox `E2_JOURNEY=episode-delivery-preview` opens the real History and popup with a
synthetic episode and accounts, checks the native source permission prompt and revocation, and
asserts nothing is queued while reviewing. It does not verify a live provider account or delivery.
The personal library is a projection, not a stable canonical work/edition graph.

## R2: learning pilot (P1 in category roadmap)

Removing a lesson or deleting a course confirms the local record as displayed, not merely its ID.
The same transaction checks for new completion, saved playback evidence, and changed course
children. If it changed, review the current course and confirm again. The exact Firefox ZIP
`learning-delete-review` journey queues both real cross-tab races, distinguishes a local draft
from saved evidence, and checks that unrelated Learning and History survive a native restart.

If a selected course is deleted in another tab, typed lesson titles, URLs, and pasted links
stay in the current Learning tab without selecting a replacement automatically. The user
chooses a course and loads the kept draft explicitly, without overwriting an existing draft.
Loading does not save anything; the next explicit Add action does. Exact installed Firefox
`learning-draft-recovery` verifies both rejected queued writes and explicit recovery, then
checks that the resulting saved lessons survive add-on restart.

Initial local pilot in PR #44; exact-head certification pending. Introduce an explicit user-selected course/lesson relation
rather than relabel every YouTube video. Design schema/versioning and destination capability fences
first, ensuring learning never routes to film/anime trackers. Start with one chosen YouTube
playlist and local manual lessons. Test reorder, repeated videos, 3 sessions, offline restart,
exact resume and inert export. Add a second verified provider before cross-provider claims.
No LMS grades, certificates, automatic quiz answers or fabricated completion.

## R3: spoken audio and long-form reading (P1/P2)

Not implemented as dedicated categories. Podcast GUID/episode, audiobook edition/chapter,
foreground article dwell and explicit PDF reader/page progress need distinct evidence models.
Pilot a user-approved source per category. Keep local-only until destination contracts are checked.
Never infer ordinary browsing or retain full article/document content.

## R4: optional expansion (P2/P3)

Initial local manual journal and ListenBrainz JSONL import in PR #44; exact-head certification pending.
Automatic music track identity/listening pilot after demand validation; Last.fm/ListenBrainz delivery feasibility.
Native games and other external media only via approved imports/companion. The knowledge graph
needs stable work/unit IDs, manually authored typed edges, unlink/deletion integrity and selective
exports; tags alone do not establish graph support. Desktop D0 remains a standalone Rust/Go
comparison spike after extension evidence and frozen wire contracts: Windows GSMTC, Linux MPRIS,
explicit per-app consent, user-restricted IPC, no double writer. No desktop app is certified.

## Execution order

1. Close R0.1–R0.4 above in order of dependency. Advance independent local verification while
   access or owner gates are pending; do not interpret a synthetic result as closing a live gate.
2. When R0 is stable, prioritize R1 local identity, journal and source-aware resume/authoring.
   Provider-specific mutations require their own reviewed contract and disposable account proof.
3. Keep R2–R4 opt-in categories and desktop separate from browser-extension release claims.

Scope sources: [competitive roadmap](COMPETITIVE_ROADMAP.md),
[local ledger](LOCAL_LEDGER_AND_GRAPH.md), [site compatibility](SITE_COMPATIBILITY.md) and
[historical acceptance](COMPETITOR_PARITY_HANDOFF.md).

## R2/R4 follow-up status

PR #44 includes exact-origin site routing/threshold policies, Playnite cumulative snapshot import,
YouTube playlist CSV/bulk lesson entry, opt-in Library date alerts and a local YouTube Music
pilot. These are bounded implementation slices, not proof of live support. Still open: automatic
playlist discovery and cross-provider course capture; native game sessions; automatic chapter/episode
polling; provider-specific durable episode projections; custom connector authoring; music provider
receipts and live account tests. YouTube API data retention requirements must be respected; no
unbounded persistent API metadata or hidden polling.

Custom video and reader wizard now requires an exact origin and a literal path or one trailing `/*` wildcard, tests selectors on one enabled open matching tab, previews the cleaned title with chapter number or explicit season and episode, saves a versioned local connector and exports a safe fixture without page URLs, queries, fragments, HTML or credentials. Patterns that match no open page are refused and no new host permission is requested. Cross-frame players remain unsupported; live browser acceptance is still required.

Prime Video watch-history import accepts a user-supplied CSV with the nine documented exporter columns, previews valid rows, skips malformed rows and rejects unknown columns before mutation. Repeat views remain separate, repeated imports are idempotent, and imported rows stay in a separate local activity store with UTC timestamp retention, without touching verified history or the delivery queue. No Prime Video credentials or page scraping are used; live browser acceptance is still required.

Automatic AniList airing watches added: per-title opt-in, maximum 25, bounded rate and persistent backoff, removable watch list, scheduled-time alerts. Chapter discovery remains unimplemented; no claim of real availability.

Destination-scoped episode projections are implemented for ordinary durable delivery, with explicit provider IDs, immutable queue-time numbering, original local evidence and portable history preservation. Conflicting identity pauses enqueueing. Historical backfill retains its independent mapping contract; live account verification remains pending.

Custom reader wizard extends the existing exact-origin connector rules with manga/novel kind, explicit chapter selector, content-surface progress and foreground gating. No whole-book completion or automatic provider delivery.

MangaDex chapter discovery: explicit work/language subscriptions, bounded public feed polling, baseline and numeric chapter high-water, local unread indicators and links. Other chapter providers, OS alerts and live verification remain open.

ListenBrainz now has explicit per-observed-listen submission, transient credentials and durable outcome receipts. Last.fm also has a separate explicit submission pilot. Automatic music delivery and actual account acceptance remain open.

Follow-up pilots now cover custom readers, MangaDex chapter watches, Vimeo learning, transient live YouTube playlist discovery, explicit ListenBrainz/Last.fm submissions and Playnite 10 event-file capture/import. They are bounded implementations, pending exact-head CI and real-provider/Windows certification; automatic music delivery, permanent API-derived course records and general native integration remain open.

## Checkpoint 38333d97

All four workflows passed at `38333d97`: 2,103 tests in 129 files, zero Svelte errors/warnings, both real-browser fixture suites, release audit and Trakt probe. `fa5ec388` applies the exact formatter output and restores permanent CI. This is fixture evidence, not live-site/account/Windows certification. The implemented custom reader, chapter-watch, provider-mapping and R2/R4 pilots supersede the earlier missing-feature rows above. Remaining gaps: automatic durable music delivery, persistent compliant playlist discovery, general native desktop integration, R3 category pilots, canonical work/edition mapping and provider Now Playing/ratings. Import storage usage and single-source previewed date retention are prepared; verified ledger retention is deliberately separate.

Temporary automatic ListenBrainz/Last.fm delivery sessions implemented with future-only eligibility, bounded dispatch, stop-on-uncertainty, durable receipt reuse and transient credentials. Background delivery now has a separate browser-session authorization pilot.

R3 pilot: exact-page custom podcast/audiobook-part HTML audio and article surface observations, foreground evidence, isolated store, no whole-book or reading-completion claim, independent export/deletion. Native podcast GUID/ISBN mapping, PDF page evidence, broader sites and live certification remain open.

The exact-page Journal path checks the selected tab's actual browser-window focus, not just the
tab's selected state. A pause ends the current owner's interval without adopting a background
scroll or audio position. Article, audio and PDF writes recheck the live URL, permission and
registered site after waiting for their cross-tab storage lock. Installed Firefox
`E2_JOURNEY=article-fence` previews a custom article through Sites, revokes its permission
while a real Journal write waits behind another extension tab's Web Lock, and verifies that
releasing the lock cannot save the observation. A fresh explicit grant and foreground read then
save one Journal observation, not ordinary History or a delivery. Media and site are synthetic.

The Journal also uses native [window focus](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/windows/onFocusChanged)
and [tab activation](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/tabs/onActivated)
events to fence intervals when both adjacent samples look active. An interrupted interval adds no
article dwell or audio coverage, and starts a new PDF page dwell while preserving the bookmark.
An active sample that waits for the writer lock through a native focus change cannot be written
as active afterward. The installed Firefox `E2_JOURNEY=article-attention` exercises two native
windows around a local article; it does not certify a real publisher, provider or native PDF viewer.

Audiobook chapter progress is implemented as an explicit local extension of Journal books: separate audiobook editions carry chapter bookmarks, optional seconds resume positions and listened chapters with user-confirmed or observed coverage. Books can be selected from a connected catalog search or entered manually; partial observed listening changes nothing and user confirmation is never downgraded. This is manual or explicitly supplied coverage, not automatic long-form chapter linkage or whole-book completion; no provider delivery occurs.

Podcast feed tracking is implemented as an explicit local Journal extension: a user-added RSS feed URL is fetched once, episodes are keyed by feed GUID, and each episode keeps a resume position, merged listened segments and an explicit finished flag in a bounded local store. Partial segments or positions never mark an episode finished. This is not background feed polling, automatic podcast discovery or provider delivery.

OPML subscription import extends podcast feed controls with local file preview, duplicate and malformed skipping, and explicit confirmation before fetching valid new feed URLs into the bounded store; existing feed state and GUID progress remain untouched.

Manual podcast feed refresh re-fetches one stored feed on explicit action, adds new episodes by GUID, preserves existing progress and explicit finished state, and keeps the bounded episode window; no background polling or automatic completion.

Podcast progress export writes a local JSON file with feed URLs, feed titles, episode GUIDs and titles, resume positions, listened segments and explicit finished state while excluding permissions and credentials; strict restore previews counts and writes only into an empty podcast store with no provider delivery.

Podcast progress editing lets a user edit or delete a recorded listened segment and clear an episode resume position; overlapping segments merge locally, explicit finished state is preserved unless explicitly changed, and partial progress never auto-completes.
Edits and deletions match the original time range under the podcast-store write lock,
not its position in the current list. In the installed Firefox Journal fixture, two tabs
can remove an earlier range without redirecting an in-progress edit to a different range.
A changed or removed target rejects the stale edit without a write; cancel and reopen the
current segment to proceed. The synthetic RSS journey checks that subsequent deliberate
edits survive reload without capture consent, delivery, or another feed request.

Manual PDF page bookmarks implemented as separate self-reported local records with stable IDs, edition and page bounds. Automatic native PDF viewer evidence remains unimplemented; no file access or page-content extraction is claimed.

R1 identity slice: Journal books now have explicit work-to-edition identities, ISBN checksum normalization, duplicate ISBN conflict rejection, stable session references and edition-aware JSON/JSONL export. Legacy records are unchanged. Canonical reconciliation of captured Library projections and provider edition lookup remain separate.

Explicit Library-to-Journal work links allow multiple captured provider/source projections to reference a stable local work ID and optional edition. Category conflicts and dangling edition references are rejected. This is manual identity reconciliation, not automatic merge or canonical provider resolution; original history, ratings and receipts remain untouched.

Deleting private Library details compares the reviewed saved record under the same storage
transaction as deletion. Clear compares the full reviewed collection. A cross-tab edit rejects
the old confirmation without deleting notes or overwriting drafts; reopen or refresh before a
new confirmation. The exact ZIP `library-private-delete-review` journey checks native single
and bulk prompts, Cancel, Undo, restart and preservation of unrelated History without provider traffic.

The form keeps unsaved work and edition selections when unrelated Journal data changes. If the
saved mapping or selected work/edition changed, review the current link and selection before
saving. If the chosen work or edition was deleted, choose a replacement explicitly; the form
does not fall back to another edition. Save, Unlink and Undo compare the reviewed identities
inside the same local Journal transaction. Exact Firefox ZIP acceptance (`library-link-review`)
exercises these actions across native tabs, verifies the mapping after add-on restart and uses
one synthetic local History row, no host grants and no provider traffic.

Work resume slice: exact linked Library identities, bounded ledger scan and source reopening; edition-specific manual page/chapter/percentage/time bookmarks with independent deletion and export. Cross-provider position conversion remains deliberately unsupported without explicit unit equivalence; automatic PDF observation remains open.

Journal JSON restore is local-only, strictly validates own-export schema and dependent identities, previews counts, and requires an empty journal at commit time with cross-context locking. No existing captured history or provider receipts are imported or overwritten. Work metadata can be corrected without changing category, IDs or dependent references. Selective exports cannot restore omitted data.

Explicit AniList account rating/favourite actions read the connected account and exact media ID, require confirmation, and send only the requested rating or favourite mutation. Ratings update existing entries only; no progress/status change or automatic local rating upload. Durable uncertain receipts prevent replay. Actual account certification remains required.

Separately authorized background music sessions may continue after closing Journal, using trusted browser-session storage (not persistent local storage), existing five-minute alarms, a maximum eight hours/100 attempts, and an interrupted-step marker before the existing durable receipt. Browser restart clears credentials. Stop removes authorization; interrupted or uncertain requests are never replayed. No historical or imported listens are sent. Live browser/account verification is required.

Explicit ListenBrainz Now Playing publishes only a unique fresh active music observation after account validation and confirmation, without a completion timestamp or scrobble/history mutation. Presence attempts are limited to once per minute and never automatically replayed. Trakt completion remains exclusively sync/history; no scrobble start/stop path added.

Optional YouTube playlist discovery cache stores one public playlist ID and up to 250 video IDs/titles for at most 24 hours, never the API key. Expired/revoked cache is unavailable on read and removed on the existing browser alarm; users can delete it immediately. No API-derived data is copied into permanent learning records or exports. Google account permissions: https://security.google.com/settings/security/permissions. Live compliance review remains necessary.

Opt-in web PDF page observation supports an exact permitted query-free viewer page and a user-selected container with complete numbered page elements. Only current page number, total, title, URL and bounded foreground observation time are stored locally, not document contents or reading completion. Independent deletion; no provider delivery or native browser PDF viewer support. Prefetched pages hidden by a wrapper or clipped out of it do not contribute visible area; an equal spread cannot update the bookmark. The exact Firefox ZIP fixture covers these cases and native Journal removal using a synthetic HTML viewer, not a live publisher or the native PDF viewer.

Native media observation pilot: explicit single-app Windows GSMTC and Linux MPRIS source-only recorders, bounded local JSONL, preview/deduplicated import and independent deletion. No automatic provider writes or completion inference. Actual OS runtime and standalone desktop certification remain open; see docs/NATIVE_MEDIA_PILOT.md.

## Background music authorization follow-up

The formatting-only recovery applied all 30 CI-produced patches and verified the resulting blob hash prefixes. The subsequent AniList missing-acknowledgement guard reached 2,140 passing tests across 144 files, with zero Svelte errors or warnings in main CI at `63817020`. Later commits require their own certification.

Background music authorization now rechecks capture, source and destination host permissions and tracker consent, including before provider dispatch; permission removal conservatively revokes both destinations. A browser-session stop marker prevents a queued delivery from proceeding once its dispatch guard sees revocation. An already dispatched request cannot be recalled. The mocked lifecycle tests cover competing starts, permission loss, expiry, interrupted claims, stop before dispatch and account changes. They are not native-browser worker termination or credential isolation certification. Manual/open-view/background ownership across separate options pages, provider account acceptance, and actual alarm/permission events remain independent gates.

Native journey follow-up adds synthetic session-storage probes to the installed Chromium and Firefox extensions. An injected content script must successfully read a harmless local positive control while being unable to read the session marker; Chromium also checks the marker survives actual service-worker termination and restart. Neither probe stores real credentials or sends provider data. Results require exact-head browser CI; browser-process shutdown and actual provider account certification remain separate.

Cross-page music mode ownership: manual delivery, open-Journal automatic delivery and background-session creation share a non-queuing provider-scoped Web Lock. Open-view ownership lasts until the timer stops and the active tick settles. Persistent background authorization blocks foreground delivery. Different destinations remain independent. Automatic view dispatch also rechecks source/destination permission, capture enablement, consent and expiry. Mocked contention and native cross-context acceptance must be distinguished; this change does not certify real provider writes.

Native browser fixture coverage now probes the exact music-mode lock namespace across independent extension pages in Chromium and Firefox: competing acquisition denied, second destination independent, and owner page closure releases the lock. This is browser primitive evidence only; it does not substitute for end-to-end automatic-delivery UI or provider acceptance. No provider credentials or writes are involved. Await exact-HEAD browser results before marking the probe passed.

Independent delivery-boundary audit: the selected observed listen is rechecked against current local history before reserving an attempt and again before dispatch for both music providers. A clear or mutation during preflight cannot knowingly submit stale history; an already reserved attempt remains conservatively uncertain rather than replayable. This is not an atomic recall of a request already dispatched. Muted or zero-volume music elements now report paused even when other tab audio is present. Regression tests cover clear/change before claim, clear after claim and muted playback.

Presence audit: cached active tracks require current YouTube Music host permission and capture enablement, finite bounded playback position and duration, and a unique recent active sample. ListenBrainz presence rechecks the exact track after destination access preflight, including duration. No periodic presence publication has been added; the manual feature remains separate from completed-listen delivery.

Final timing audit: background dispatch checks the clock after asynchronous permission and stop-marker reads, not before. Both automatic modes enforce the minimum interval from the previous accepted request's completion, preventing back-to-back sends after a slow preflight or response. A clock rollback or expired authorization after completion ends the session without replay. Added deterministic delayed-permission and slow-delivery regressions; these are mocked timing checks, not live provider acceptance.

## Local E4 evidence follow-up (2026-12-09)

The owner-provided evidence branch `evidence/e4-dom-snapshots` at `134e6ce` reports partial acceptance of `6157132d`: 2160/2160 tests, 145 files, fresh Chrome installation, bulk permission/registration parity, local release self-parity and independent CycloneDX schema validation. Real providers were not written. The Windows run used Node 26 rather than CI Node 24, and its SBOM digest differs from the Linux CI digest; compare provenance before claiming cross-platform byte parity. Local build self-parity is not cross-platform parity.

The prior saved reader DOM contains the exact MangaDex oneshot selectors already covered by connector tests. Its older numbered log uses the pre-normalization title “1 | Chapter 35 - Salaryman Z”; the certified reader returns “Salaryman Z - Chapter 35”. The evidence is historical and does not establish a new production marker-filter root cause. A same-document series/loading/oneshot heartbeat regression now exercises extraction through the message validator; repeat the actual live path in a fresh profile with only MangaDex enabled and a hash-verified production bundle. Do not weaken reader guards or invent a chapter number for oneshots. Record toast, content heartbeat, sender/permission/arbitration rejection reason and full ledger occurrence ID separately. Webtoons hydration, regional playback, YouTube Music, duplicate-tab CDP, GSMTC stability, Playnite/MPRIS/mobile remain blocked or partial. A deliberate replay with a distinct full ID is expected, not a duplicate-ID defect. Cross-tab simultaneous duplicate suppression still needs live acceptance.

Local completed records and in-progress resolution now have distinct consistent labels (Local vs Processing) in History and Popup. Global catalog search, loading-state count and activity wording were already present in the certified source; verify the installed bundle before treating earlier screenshots as new regressions. The nine reported source lint warnings are addressed without disabling checks or changing tag validation semantics. Exact-head CI and local retest remain required.

Additional Chromium native fixture: isolated profile with an exact MangaDex fixture grant, actual application registration, synthetic reader DOM at the original origin intercepted locally, same-document history.pushState from series through loading to oneshot, durable start and page-counter checkpoint with the same full occurrence ID, and no provider queue. External network is denied. This test strengthens the worker/ledger boundary beyond the unit heartbeat regression, but is not a live-site reproduction or a native permission-prompt test.

### E4 third-session follow-up (evidence 52857a8)

The local run at d0f88ac passed 2162 tests and zero lint warnings/errors. The live MangaDex report remains a blocker: raw e4-mdspa.log records hydrated header but zero images at the sampled instant, no toast root and empty ledger; the narrative differs on root presence. Do not infer an extraction-marker bug from that evidence. The d0f88ac Chromium CI failed before reader navigation at the MangaDex checkbox locator, so the native SPA fixture was not certified. The fixture now uses the established custom-site grant path, verifies isolated content-script startup, then exercises delayed reader hydration and durable capture. Production recovery now re-executes the guarded content entry point on a permission-checked exact MangaDex chapter URL transition and wakes the heartbeat on coalesced reader DOM readiness changes; the image/reader evidence requirement is unchanged. Neither change certifies live Nuxt capture until retested. The Windows Media Player snapshots are valid evidence of initial recorder operation, not re-acquisition or qualified listens. The WinRT manager is refreshed during recovery; the native Journal import gets a real-browser duplicate-preview probe. The SBOM digest difference is explained by platform-specific optional package license metadata, not dependency identity drift. No license evidence was invented. Real Webtoons/YTM, duplicate tabs, remote accounts, and unsupported native environments remain blocked pending independent acceptance.

### E4 fourth-session reconciliation (evidence d0e5ff3)

Exact-head 3fcfe0b passed 2164 tests/145 files, all four workflows, zero lint and Svelte
errors/warnings. Chromium log explicitly passed synthetic MangaDex oneshot startup/checkpoint,
native observation import/duplicate preview and audible arbitration; Firefox passed its fixture
suite. Evidence d0e5ff3 raw md-live-result.json has MANGADEX_GRANT=false, registrations=[], a
browser-verification route and zero chapter links, so the fourth attempt cannot certify or refute
the fixed live reader path. Earlier installed-bundle ambiguity further limits attribution. Keep
live MangaDex, GSMTC reacquisition, real recorded-file import, YTM, provider and unsupported OS
acceptance open. Corrected stale R2/R4 documentation: both authorized automatic music modes exist.

Additional boundary fixes: MangaDex constructs state from verified reader metadata without an
unrelated document-title dependency, rejects empty image source and invalid counter ranges; native
JSONL rejects empty recordings instead of silently presenting no preview; GSMTC checks the recovery
deadline after async reads and refuses whitespace-only artist/title. Regressions cover the reader
and import changes. No claim of live acceptance or Windows execution of this new change.

### Fifth local session and toast revocation follow-up

The [fifth-session evidence](https://github.com/smresponsibilities/omniscrobbler/blob/5d88231d386d2d53697a1487bf2e398e7be14c93/e4-dom/pr44-5/E4_SIGNOFF_REPORT.md) verifies live MangaDex oneshot capture and completion, stable occurrence across 79 page transitions, reload deduplication, actual permission revocation, Windows GSMTC reacquisition and actual-file Journal import. Automatic music delivery controls exist for ListenBrainz and Last.fm (open Journal and separately authorized background session); actual capture and authorized delivery remain open. Exact baseline 3b90353 passed workflows 48407319207, 48407319223, 48407319240 and 48407319148.

The remaining stale page toast is addressed by an explicit-intent UI fence: matching intent is required to render or sample, removal hides the toast and invalidates outstanding responses, and renewed intent permits fresh observations without accepting old responses. Background permission/identity checks are unchanged. Browser-native removal reconciles intent asynchronously. Exact-head regression and native live confirmation are still required. No provider writes were made.

## R1 reversible-action checkpoint (2026-12-24)

Local branch `freebuff/3a2891db6aaaafecbb9ff093` now has reversible local actions for the small R1 gaps: bulk session commit undo (`da2bc62`), work metadata and status undo (`3a8fbda`, `b92a6ff`), edition edit and removal undo (`339e0f0`, `440034c`), manual session, work and relationship add undo (`7da042d`, `b5e3535`, `c593bf1`), listened chapter add and removal undo (`66848f1`, `1f3a958`), Library identity unlink and link edit undo (`31cd20b`, `712732e`), Library personal detail removal, edit and clear undo (`5da0529`, `13f713a`, `48e4f8f`), audiobook bookmark save undo (`335958b`), reading bookmark removal and edit undo (`8243dfb`, `a1fd638`), MAL import dry run and rollback (`27eae72`), destination episode mapping conflict preview (`6c88e5a`) and Vimeo/Twitch safe resume links (`16f1383`). Each slice has a focused test, and none sends anything to a destination.

`bebfd16` tidies the Library and WorkResume undo UI. Each page keeps one undo row per action, clears stale undo rows on open, save, clear or a new mutating action, removes duplicate notices, and stacks the undo row at narrow widths. The browser check used injected mock `chrome.storage` data on the options page at 1024 px and 360 px, not a loaded extension. At `bebfd16`, lint, type check, both builds and the full suite (177 files, 2,675 tests) passed. This is local evidence only; exact-head CI has not yet run for these commits.

The five remaining R1 gaps now have local slices: explicit alternate-source resume mappings with safe URL validation and optional seconds equivalence (R1-C); explicit Trakt rating and favourite inspection and mutation with durable uncertain-outcome receipts (R1-D/J); selective guarded journal CSV export alongside existing history CSV/NDJSON and journal JSONL (R1-H); English and Spanish navigation locale support with document language and direction (R1-I); and canonical Library work identity across added or removed provider IDs for work resume (R1-E). Live provider account writes, fuller translation coverage, and automatic canonical provider resolution remain separate verification gates.

The exact installed Firefox WorkResume case creates a Journal series, links synthetic show and
anime History through Library, and saves an explicit alternate URL without opening it. Only the
latest linked checkpoint of the matching kind can supply seconds. Deleting that occurrence in
another History tab invalidates the already-open Journal view, including the generated timestamp,
without removing the saved alternate mapping. Session-only checkpoints do not invalidate the
History projection. The test does not visit media hosts or grant access, create jobs, or send to
providers.

## DEV-02 local checkpoint (2026-12-25)

Branch `freebuff/3a2891db6aaaafecbb9ff093` now has three local DEV-02 slices: paged reader counters for book and generic readers (`b1c6b59`), the explicit reread near-start gate (`ee8a389`) and historical canonical MangaDex marker backfill at `7e4070e`. The backfill indexes existing completed MangaDex history once per ledger boot and in portable imports, keeps existing markers, and does not change completion rules for readers without a page counter. Local checks at `7e4070e`: lint, type check, both builds, UI control gate and the full suite (182 files, 2,717 tests) passed. Remaining DEV-02 scope: alternate-release review in the installed popup, live reader DOM acceptance and combined certification. Exact-head CI was not checked.

## DEV-03: recover a conflicting episode mapping

A destination rule with the wrong provider identity or an overlapping match now
moves its exact occurrence from Processing into Needs confirmation. It retains the
captured episode and the proposed title but creates no delivery job. It is not
retried automatically while the rule is in review. A stale conflict result cannot
overwrite newer episode information or a queued/delivered occurrence.

The popup opens and focuses the episode rules panel directly. Edit the provider
rule, or explicitly map the episode for this occurrence without changing its
original evidence. Confirming again freezes the resulting destination units on
queueing; fixing the rule or correcting the episode alone never sends anything.
Existing jobs, receipts and prior history are untouched.

The local installed-popup fixture uses synthetic occurrence records, real browser
storage and keyboard actions, not a connected provider. Use
`E2_JOURNEY=episode-conflict` with the existing Chromium test, or the Firefox
journey in `tests/browser/manga-release-firefox.py`. For Firefox builds that require
it, pass `MOZ_REMOTE_ALLOW_SYSTEM_ACCESS=1` only to that disposable WebDriver
process; the harness supplies the installed geckodriver directly.

DEV-03 follow-up: explicit media metadata now retains a season-zero observation
and an exact fractional source episode (for example, 6.5). An episode range maps
whole observations only. Map a fractional episode by entering the same source
value in both fields; its destination must be a positive whole episode. An
integer-only destination whose intended episode is absent, zero, or fractional
stops in Needs confirmation rather than queuing an invalid send. No rounding,
cross-provider episode inference, or unsupported source claim is introduced.

An explicit re-confirmation of that one reviewed occurrence may apply a
destination rule saved after capture. Captures not in that review keep their
original rule-time boundary. Concurrent edits to the raw episode or other
review identity reject a stale queue attempt. Saving the rule itself creates no
delivery work. Source episode and provider episode remain independently stored.

Run the offline installed Firefox acceptance with
`E2_JOURNEY=fractional-episode` in the same disposable test runner. It uses a
synthetic ledger occurrence and a real extension options form; this is not
live streaming-site or provider delivery acceptance.

## DEV-04: bind video evidence to the current page

For player-backed connectors, same-document navigation can leave one of two
things stale: the old video is still playing after a new title appears, or an
updated player is using the old title. Do not start a new occurrence until
independent playback and title/unit evidence agree. The selected media element,
browser media-load epoch and current transport URL are transient content-process
evidence. They do not enter the heartbeat, export, logger or ledger. Merely
seeking, changing the URL, or changing a title is not a handoff. A paused initial
player does not pin a placeholder title. Same-route quality changes remain
compatible. Leaving a route clears pending replay gestures.

The worker verifies the currently permitted tab URL before arbitration and again
before the durable video capture. Ordinary in-page anchors and exact known
same-source IDs remain compatible; a distinct generic route, hash router, or
video ID does not. No permissions were added. Media-source and load semantics
follow the [HTML standard](https://html.spec.whatwg.org/multipage/media.html);
tab URL inspection uses only existing
[extension host access](https://developer.chrome.com/docs/extensions/reference/api/tabs).

The focused installed Firefox journey is `E2_JOURNEY=video-route` in
`tests/browser/manga-release-firefox.py`, with the production Firefox build,
local geckodriver and ffmpeg. It decodes silent generated loopback video, drives a
same-document route, and checks raw local starts and zero queue/receipts.
Setup grants only loopback in a disposable profile; it is not a test of the
native permission prompt, a genuine streaming site's DOM, completed provider
delivery, or a universal claim for connectors without player evidence.

### Browser Back/Forward does not start a second watch

Firefox and Chromium can restore the original native document instead of loading
a new one. The worker uses a fresh opaque activation for admission checks. A
response sent before page suspension cannot update the restored page's notice.
An interrupted active tab cannot credit time between activations.

The session writer separately parks at most eight recent displaced video
checkpoints per tab, behind the existing local session TTL, so an attested
return to that native document can continue the original occurrence. Parked
checkpoints are never popup playback or authorization evidence for page actions.
They still obey the current host permission and local capture policy; deleting
the underlying occurrence closes its parked checkpoint rather than reviving it.

Firefox exposes a browser sender document ID from [version 153](https://developer.mozilla.org/en-US/docs/Mozilla/Firefox/Releases/153).
When it is missing, the injected script creates a random ID that stays with that
document across Back and Forward. The worker accepts the ID only after an
extension-only reply from the browser's [current top frame](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/tabs/sendMessage).
It checks once per activation; concurrent messages share that check. A stale
frame, navigation during the check, or failed reply cannot authorize capture.
The fallback does not override a native ID or grant site access.

The fallback lab on Firefox 162 disables the sender ID in a separate build.
That is not stock compatibility evidence. The desktop minimum is Firefox 153.0;
the Android manifest minimum remains 142.0 and is not certified by desktop tests.
Mozilla identifies 140.17.0 as the [final, out-of-support ESR 140 build](https://firefox-admin-docs.mozilla.org/release-notes/#firefox-158).
The older failing stock-140 receipts are historical, not certification for the new floor.
The hosted acceptance lane installs the exact production ZIP on
[Mozilla Firefox 153.0 ESR](https://archive.mozilla.org/pub/firefox/releases/153.0esr/),
checks the published browser archive checksum and the installed extension's served
member bytes, and runs the native-ID journey in a loopback-only network namespace.
Only a passing `stock-153-bfcache.json` receipt certifies this browser and package.
The runtime fallback remains fail-closed; no manifest permissions changed.
Neither lane certifies signed store installation, Chromium, or live-site playback.

`E2_JOURNEY=video-bfcache` uses a real Firefox native host Allow, generated silent
loopback video, and actual browser Back and Forward. Old behavior leaves the
first video stale in History. The corrected package resumes that occurrence;
Forward does not revive the other one after it is deleted in History. The synthetic
test does not certify a real
media service, connected provider, installed Chromium, or signed store.
