# Sanitized E4 DOM snapshots

Captured during the local E4 verification of commit bdd316af37d9709edd90749f18cff714c4f03384
(2026-12-08) on a dedicated browser profile. These files are accessibility-tree (UI Automation)
dumps of the extension's own pages and of two native browser dialogs, plus the DOM-derived text
output of the per-site live tests (page titles, toast states, History view text, ledger reads).

Sanitization applied before publishing:
- absolute machine paths replaced with <repo>, <user>, <cache> placeholders
- profile directory names replaced with <e4-profile>
- ANSI escape sequences stripped
- process/window listings, scripts, screenshots, pid files and anything outside the DOM
  snapshot set were excluded
- no secrets or account data exist in these captures; no provider was written to

Files prefixed cu- are raw capture logs; see E4_SIGNOFF_REPORT.md sections 11 and 12 in the
verification session for interpretation. Extension id omniscrobbler@shivammahajan.com is the
public store identity declared in wxt.config.ts.
