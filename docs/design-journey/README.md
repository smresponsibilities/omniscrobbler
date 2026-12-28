# CS-089 design journey artifacts

Verbatim copies of the Antigravity workspace artifacts that record how the Anodized
Cover-Tint design was researched, reviewed, and finalized before it was executed as
ticket CS-089 (commit `55a53ad`, 2026-12-03). Nothing in this directory has been
edited; every file is a byte-identical copy of the original in the local Antigravity
brain storage (`C:\Users\sm\.gemini\antigravity\brain\...`).

## The chain, in order

All times are local (UTC+5:30) on 2026-12-02 unless noted.

1. **21:40 — reference screenshots uploaded.** The user pasted two screenshots of the
   Jumpseat iOS app into the design conversation with the instruction to stop producing
   generic output and match that level of craft. Captured in `uploads/` as
   `media_1796227653510_79c53e05.png` and `media_1796227656781_fd308241.png` (session
   `92f34266`).
2. **21:45–21:51 — feedback screenshots uploaded.** Seven more images pasted during the
   review of intermediate concepts (session `a2f4c443`). They are kept with their
   original Antigravity media filenames; the session transcript does not name them
   individually.
3. **21:53 — concept studies rendered.** `ui-concepts.html` is the single-file prototype
   sheet with five structurally distinct studies: `0. Hybrid: Anodized Cover-Tint (#3 + #1)`
   (picked direction), `1. Anodized HUD`, `2. Braun Field Instrument`,
   `3. Expressive Cover-Tint` (Pano Scrobbler evolution), and
   `4. Criterion Bookplate Index`. `ui-concepts.png` is the headless-Chrome render of
   that sheet — the visual verification loop described in `docs/UI_CRAFT_GUIDE.md`.
4. **21:54 — `docs/UI_CRAFT_GUIDE.md` written** into this repository, distilling the
   method (anti-slop checks, three optical layers, screenshot verification).
5. **22:12 — `implementation_plan.md` finalized** (session `a2f4c443`), the executable
   WP-1..WP-7 specification. Committed separately at `docs/implementation_plan.md`.
   It names `ui-concepts.html` (Study 0) as its visual target.
6. **22:30 — browser verification evidence.** `browser-evidence/final_step_8.png` is the
   screenshot Antigravity captured while verifying the concept in a real browser
   (session `e86f9c8b` evidence attached to the design conversation).
7. **2026-12-03, 20:57 — executed as CS-089** in commit `55a53ad`: `src/ui/cover-tint.ts`,
   the `theme.css` token set, the popup hero/stepper, the Shadow DOM page toast, the
   five-tab options IA, webhook edit/test, and History void/retry polish, alongside
   `docs/UI_CRAFT_GUIDE.md`.

## File map

| File in this directory | Original location (Antigravity brain) | Written |
| --- | --- | --- |
| `ui-concepts.html` | `a2f4c443-c0a9-4045-a771-d39addef1bbe\scratch\ui-concepts.html` | 02-12 21:53:35 |
| `ui-concepts.png` | `a2f4c443-c0a9-4045-a771-d39addef1bbe\scratch\ui-concepts.png` | 02-12 21:53:44 |
| `uploads\media_1796227653510_79c53e05.png` | `92f34266-b197-4128-818e-b5182253d0b1\.user_uploaded\` | 02-12 21:40:23 |
| `uploads\media_1796227656781_fd308241.png` | `92f34266-b197-4128-818e-b5182253d0b1\.user_uploaded\` | 02-12 21:40:23 |
| `uploads\media_1796228047769_b405e643.png` | `a2f4c443-c0a9-4045-a771-d39addef1bbe\.user_uploaded\` | 02-12 21:45:17 |
| `uploads\media_1796228065594_966abd65.png` | `a2f4c443-c0a9-4045-a771-d39addef1bbe\.user_uploaded\` | 02-12 21:45:17 |
| `uploads\media_1796228423514_f988e9ab.png` | `a2f4c443-c0a9-4045-a771-d39addef1bbe\.user_uploaded\` | 02-12 21:51:39 |
| `uploads\media_1796228426980_b1337cc6.png` | `a2f4c443-c0a9-4045-a771-d39addef1bbe\.user_uploaded\` | 02-12 21:51:39 |
| `uploads\media_1796228429041_121f7cef.png` | `a2f4c443-c0a9-4045-a771-d39addef1bbe\.user_uploaded\` | 02-12 21:51:39 |
| `uploads\media_1796228465929_ed011365.png` | `a2f4c443-c0a9-4045-a771-d39addef1bbe\.user_uploaded\` | 02-12 21:51:39 |
| `uploads\media_1796228495971_65ce378d.png` | `a2f4c443-c0a9-4045-a771-d39addef1bbe\.user_uploaded\` | 02-12 21:51:39 |
| `browser-evidence\final_step_8.png` | `92f34266-b197-4128-818e-b5182253d0b1\browser_evidence\e86f9c8b-cbae-4598-bcfb-8487efe88606\` | 02-12 22:30:29 |

## What is deliberately not committed

The raw session transcripts (`transcript.jsonl`, `transcript_full.jsonl`, and their
chunk files, about 1.4 MB of JSONL under `92f34266-...\.system_generated\logs\`) stay
out of the repository. They contain the full conversation including model and user
identifiers; the documents above plus `docs/UI_CRAFT_GUIDE.md` and
`docs/implementation_plan.md` carry the design reasoning without the noise.

## CS-115 Sites tab (added 2026-12-28)

These files are new work for CS-115, not Antigravity copies.

1. **Concepts.** `sites-concepts.html` holds three structurally distinct directions for the
   Sites tab on the real theme tokens: A, a site shelf; B, a three-pane control room; C,
   category posters. Open it with `#a`, `#b` or `#c` to render one concept.
   `sites-concept-a.png`, `sites-concept-b.png` and `sites-concept-c.png` are the headless
   Chrome renders, and `sites-concepts.png` shows all three.
2. **Pick.** The collaborator picked B, the control room. The owner confirms it in the PR review.
3. **Built.** `sites-b-built-1280.png` (dark), `sites-b-built-1280-light.png`,
   `sites-b-built-catalog.png` and `sites-b-built-400.png` are screenshots of the built
   extension in headless Edge. The tracked sites in them come from stubbed permission answers,
   because a headless browser cannot answer the permission prompt.

## CS-112 theme directions (added 2026-12-28)

`theme-concepts.html` shows three palette and texture directions, each on a redesigned History
and Journal tab: A, Midnight Plum (today's rose identity, deepened); B, Aurora Graphite (teal on
graphite); C, Ember Ink (amber on warm charcoal). All three use a dark grey base instead of
near-black, lighter raised surfaces for depth, one accent, and a fine grain over soft colour
glows behind the panels, never on them. `theme-concept-a.png`, `theme-concept-b.png` and
`theme-concept-c.png` are the headless Chrome renders. CS-112 asks to build on the CS-089
direction, so B and C need the owner's agreement to a rebrand.

## CS-117 palettes (added 2026-12-28)

The three directions shipped as a Preferences setting, with Midnight Plum as the default.
`palette-*.png` are screenshots of the built extension in headless Edge: each palette on the
Sites tab in dark mode, Aurora and Ember in light mode, and the palette picker in Preferences.

## CS-116 history artwork and site icons (added 2026-12-29)

`cs116-*.png` are screenshots of the built extension in headless Edge with seeded sample
history. `history-off` is the first visit: bundled marks and category icons only, plus the
one-time "Show thumbnails" offer. `history-on`, `-on-light` and `-on-400` show YouTube stills
after opting in; MangaDex and Crunchyroll fall back to the category icon because their
`/favicon.ico` is missing (CS-118). `sites-icons-catalog` shows the category icons in the site
views and the per-site marks; `prefs-artwork` shows the opt-in switch.
