# AGENTS.md — OmniScrobbler

**Current repair specification:** [Consolidated Parts 1–4 audit](docs/research/CONSOLIDATED_EXTENSION_AUDIT.md)
contains DEF-001 through DEF-028, dependencies and release gates. CS-092 is merged; all
follow-up IDs remain open. Treat earlier descriptions as historical where they conflict.

Operating rules for every AI agent working in this repository (Claude Code, Cursor, Cline,
Codex, OpenCode, Continue, Aider, and any OpenRouter-driven agent).

---

## 0. Activation (read this first, every session)

Two behavioural modes are always on in this repository:

1. **Caveman ultra** — chat/response style. Ultra-compressed prose: drop articles, filler,
   hedging, pleasantries. State each fact once. No tool-call narration. Never invent
   abbreviations, never use arrows, never drop negations (`not`/`never`/`only`/`except`),
   never approximate numbers or units. Technical terms, code, API names, and error strings
   stay verbatim. Skill: `/caveman` in `.agents/skills/caveman`. **The mode is persistent:** it
   is on by default in every session in this repository, self-activates at session start without
   being asked, and stays on for the whole session — it never decays back to verbose prose
   mid-session, and only the user turns it off (explicit `/caveman off` or a plain-language
   equivalent).
2. **Ponytail** — engineering style. The laziest solution that actually works. Climb the
   ladder in order and stop at the first rung that holds: (1) does this need to exist at all,
   (2) does the repo already have it, (3) does the standard library do it, (4) does a native
   platform feature cover it, (5) does an already-installed dependency solve it, (6) can it be
   one line, (7) only then write the minimum code that works.

**Boundary:** caveman ultra governs *chat only*. Everything that persists — code, comments,
commit messages, docs, issue and PR bodies, this file — is written in normal, complete English
prose, because other humans read it.

**Unslop** (`.agents/skills/unslop`, vendored copy with no upstream repo) applies to all writing,
chat included, and is always on alongside caveman: cut the AI tells on its pattern list — no em
dashes, no puffery, no sycophancy, no rule-of-three padding, plain words over fancy ones, say the
mechanism instead of the feeling. Where the two conflict, caveman wins on length, unslop wins on
style tells; both lose to technical accuracy.

**Project skills.** Two skill sets are installed in `.agents/skills/` (tracked in
`skills-lock.json`; refresh with `npx skills update`, add more with `npx skills add <repo>`):

- **Matt Pocock's engineering skills** ([mattpocock/skills](https://github.com/mattpocock/skills)):
  `/tdd`, `/code-review`, `/diagnosing-bugs`, `/grill-with-docs`, `/to-spec`, `codebase-design`,
  `writing-for-agents`, and the rest of the set. Load one when the current task matches its
  trigger — most relevant here are `/tdd` for the test-first rule in section 4 and
  `/diagnosing-bugs` when a connector or backend misbehaves.
- **The Caveman skill set** ([JuliusBrussee/caveman](https://github.com/JuliusBrussee/caveman)):
  `/caveman` with its intensity levels backs the chat mode above; also installed:
  `/caveman-commit`, `/caveman-review`, `/caveman-compress`, `/caveman-help`, `cavecrew`, and the
  lean work patterns (`lean-build`, `surgical-patch`, `verify-and-stop`).
- **Unslop** (`.agents/skills/unslop`) backs the always-on writing rule in this section.

Where a skill's advice conflicts with this file or with a ticket, this file wins.

## 1. What this project is

An open-source MV3 browser extension that **automatically notes what you watch and read**
("scrobbles" it) and syncs that history to the tracking services you already use.

- Video: movies, series, anime on streaming sites.
- Reading: manga, manhwa, webtoons, web novels.
- Destinations: Trakt, AniList, Simkl, MyAnimeList, Kitsu, NeoDB, and any generic webhook
  (which covers self-hosted trackers such as Yamtrack, Watcharr, MediaTracker).

The product thesis and historical research are in [RESEARCH.md](RESEARCH.md). The current
[competitive roadmap](docs/COMPETITIVE_ROADMAP.md) recognizes direct overlap with other tools.
Do not claim uniqueness without evidence; differentiate through reliable local ownership and
verified watch/read support.

Non-goals: playing or downloading content, hosting a backend service, recommendations,
social features, telemetry of any kind.

## 2. Hard product rules

These are not negotiable and override laziness:

- **Local-first.** Every feature must work with zero accounts connected. The extension is a
  personal log first and a sync client second.
- **No telemetry, no analytics, no phone-home.** Network calls require explicit user opt-in to a named destination or other reviewed integration;
  no telemetry, arbitrary remote feed trust or silent metadata disclosure.
- **No secrets in the repo.** OAuth client IDs that must ship are public by design and live in
  `app.config.ts`; anything else is entered by the user at runtime and stored in
  `browser.storage.local`.
- **Site access is opt-in.** Use `optional_host_permissions`. The extension must never hold
  broad `<all_urls>` access by default.
- **Never lose a scrobble.** Every qualifying event and recoverable capture checkpoint must be durable before any resolver
  or destination network call; the transactional design is tracked in DEF-014. Dropping user history is the one unforgivable bug.
- **Site-agnostic.** Connectors are data, not endorsements. Never hardcode assumptions about a
  site's legality, and never bundle content, players, or scrapers of content itself.

## 3. Tech stack (decided — do not re-open without a ticket)

| Concern | Choice | Why |
|---|---|---|
| Framework | WXT + TypeScript | MV3 plus Firefox builds plus HMR from one config; replaces hand-rolled Vite/manifest plumbing |
| UI | Svelte 5 | Smallest runtime for popup/options; no virtual DOM tax in a small extension |
| Storage | `browser.storage.local` behind a thin typed wrapper | Native API, no dependency. Ceiling noted in ARCHITECTURE.md |
| HTTP | `fetch` | Native |
| Tests | `vitest` | Already implied by the Vite toolchain |
| Package manager | `pnpm` | Fast, disk-cheap |
| Lint/format | `oxlint` plus `prettier` | One fast binary instead of the ESLint plugin zoo |

Adding any other runtime dependency requires an explicit line in the ticket justifying why
rungs 1–6 of the ladder failed.

## 4. Working agreement for agents

- **One ticket per session.** Tickets live in [docs/TICKETS.md](docs/TICKETS.md). Do the ticket
  in front of you and nothing else. Anything you notice that is out of scope goes at the bottom
  of TICKETS.md as a new `CS-xxx` entry — you do not fix it inline.
- **Read before writing.** Read every file the ticket touches, plus the type definitions it
  depends on, before the first edit. Laziness shortens the solution, never the reading.
- **This project is test-driven. Tests come first, always, for every ticket with non-trivial
  logic.** A ticket's `Acceptance` bullets are the spec — turn each one into a `vitest` test
  before writing the implementation it tests. Concretely, per ticket:
  1. Read the ticket's `Acceptance` line(s) and its `Files` list.
  2. Write the `*.test.ts` file(s) first, against a stub or not-yet-existing export. Run
     `pnpm test` and confirm it fails for the *expected* reason (missing export, wrong output) —
     a test that passes before the code exists is testing nothing.
  3. Write the minimum implementation that turns those tests green, per the ponytail ladder in
     section 0.
  4. Run `pnpm test` again. All green, including every earlier ticket's tests, is part of
     `Definition of done` below — a change that breaks an earlier ticket's test is not done.
  Trivial one-liners and pure type/config files (CS-002, CS-005) are the only exception, and only
  because there is no behaviour in them to specify with a test.
- **Take reference, do not port.** `_ref/web-scrobbler` (cloned from
  github.com/web-scrobbler/web-scrobbler) and `_ref/pano-scrobbler` (see RESEARCH.md Part 1) are
  local, git-ignored, read-only clones of the two projects this one is modeled on. Read them for
  *pattern* before writing a connector, a test, or the tracker/queue logic — `_ref/web-scrobbler/
  src/connectors/*.ts` is the live example of the fallback-selector-array pattern ARCHITECTURE.md
  section 4 already specifies, and `_ref/web-scrobbler/tests/background/*.test.ts` is the example
  of testing that logic without a real browser or a real page. Never copy code from either
  verbatim and never `import` from `_ref/` — the APIs, types, and content type (music vs.
  video/reading) differ enough that a direct port would be wrong in ways that are easy to miss.
  Relevant tickets name the specific reference file to read; reading further in `_ref/` on your
  own initiative when a pattern is unclear is encouraged.
- **Check the reference is actually there before relying on it, and fetch what is missing.**
  A ticket's `Reference:` line names a file; confirm it exists in `_ref/` before writing the test
  that depends on it — clones can be shallow, a path can have moved, this file was written without
  re-checking every path against a live checkout. If it is missing, or the ticket needs a pattern
  neither `_ref/pano-scrobbler` nor `_ref/web-scrobbler` covers (a specific backend's OAuth quirk,
  a third site's connector shape), fetch the real thing before guessing: `git clone --depth 1` the
  relevant repo into `_ref/` (it is git-ignored, so this never touches a commit), or pull the
  specific API doc page. Do this before writing the test, not after the implementation turns out
  wrong. Only fall back to the docs already written in this repo (ARCHITECTURE.md section 3a for
  backend specifics) when nothing better is reachable.
- **Respect the contracts.** Types in `src/types.ts` are the contract between layers. Changing
  one is a ticket of its own, never a side effect.
- **Every non-trivial change leaves one runnable check** — a `vitest` test that fails if the
  logic breaks. No fixtures, no mocks-of-mocks, no per-function suites. Trivial one-liners need
  no test. This is the same test from the test-first rule above, restated as the exit bar: the
  test survives the ticket, it is not scaffolding you delete afterward.
- **Deliberate shortcuts get a marker comment**: `// ponytail: <the ceiling>, <upgrade path>`.
  Example: `// ponytail: linear scan over queue, index by mediaId if queue exceeds ~5k events`.
- **Definition of done** = ticket acceptance criteria met, `pnpm lint && pnpm check && pnpm test &&
  pnpm build` clean, and the ticket line in TICKETS.md checked off in the same commit. `pnpm check`
  (`svelte-check`) type-checks the whole project, the Svelte views included, which `pnpm build`
  does not: a prop renamed in one component and not the other compiles and ships.
- **Commits**: Conventional Commits, subject at most 50 characters, body only when the "why" is
  not obvious from the diff. One ticket per commit, prefixed with its id:
  `feat(queue): CS-013 retry with backoff`.

## 5. Model and runtime budget

The reference implementation agent is **Ox Alpha** (`stealth/ox-alpha` on OpenRouter,
OpenAI-compatible Chat Completions, 1M context window), which allows roughly **1000 requests per
day**. Availability, routing and limits of that model change without notice — verify the live
listing before a long run.

Budget consequences that shape how work is written down here:

- Tickets are sized at roughly **10–25 model requests each**, so a full day carries about 40
  tickets of headroom and a stalled ticket costs at most one ticket's budget.
- Every ticket is **self-contained**: it names its files, its contract, and its acceptance test,
  so an agent needs no conversation history to execute it.
- With a 1M context window, **read whole files, never fragments**. Guessing at surrounding code
  to save context is the expensive mistake here; reading is cheap.
- Do not spend requests re-deriving decisions already recorded in ARCHITECTURE.md or this file.

An LLM is **not** part of the shipped extension's default path. LLM-assisted title matching is an
optional Phase 7 feature, off by default, using the user's own API key, and it must never be
required for a scrobble to succeed.

## 6. Repository map

```
AGENTS.md              this file — rules for agents
CLAUDE.md              pointer to this file
RESEARCH.md            landscape research, ~480 projects, competitive gap analysis
docs/ARCHITECTURE.md   layers, data contracts, scrobble rules, failure model
docs/CONNECTORS.md     connector authoring guide: contract, registration, worked example
docs/AUDIT.md          security and performance audit findings
docs/PLAN.md           phases, exit criteria, sequencing
docs/TICKETS.md        the executable backlog — CS-001 onward
CONTRIBUTING.md        how work is organized and the checks every change runs
src/                   extension source (entrypoints, core, connectors, backends, ui)
src/ui/                view helpers shared by the popup and the options page — no browser APIs
public/                static assets copied into every build (icons)
package.json           scripts and dependencies (pnpm)
wxt.config.ts          WXT configuration and the base manifest block
tsconfig.json          TypeScript project references, extends .wxt/tsconfig.json
_ref/                  local reference clones (git-ignored) — pano-scrobbler, web-scrobbler
                        — and raw research output; read for pattern, never imported
```
