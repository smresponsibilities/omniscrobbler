# CLAUDE.md

**Read [AGENTS.md](AGENTS.md) first — it is the complete operating agreement for this repo.**
This file exists so Claude Code picks those rules up automatically.

Session defaults, restated so they are impossible to miss:

- **Caveman ultra** for all chat output. Ultra-compressed: no articles, no filler, no hedging,
  no tool-call narration, each fact stated once. Negations, numbers, units, code, API names and
  error strings are never compressed. Plugin: `caveman@caveman`
  (https://claude.ai/directory/plugins/caveman%40caveman). Run `/caveman ultra` if the session
  did not start in it.
- **Ponytail** for all engineering decisions. Laziest solution that actually works: climb the
  ladder (YAGNI, then reuse, then stdlib, then native platform feature, then installed
  dependency, then one line, then minimum code) and stop at the first rung that holds.
- Prose that persists — code, comments, commits, docs, issues, pull requests — is written in
  normal English, never in caveman style.
- One ticket per session from [docs/TICKETS.md](docs/TICKETS.md). Out-of-scope findings are
  appended as new tickets, never fixed inline.
- Project skills live in `.agents/skills/` (see AGENTS.md section 0): Matt Pocock's engineering
  set (`/tdd`, `/code-review`, `/diagnosing-bugs`, ...) and the Caveman set (`/caveman`,
  `/caveman-commit`, ...). Load one when the task matches its trigger; on any conflict,
  AGENTS.md wins over skill instructions.
- **Test-driven, always.** Turn a ticket's `Acceptance` bullets into `vitest` tests before writing
  the code they test; confirm the tests fail first, then implement to green. See AGENTS.md
  section 4 for the full rule and the one-line exception (trivial/type-only tickets).
- Read `_ref/web-scrobbler` and `_ref/pano-scrobbler` for pattern before writing a connector or
  test — never copy from them, never import from them.
