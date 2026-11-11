---
stage: 1
stale_days: 30
drill_max_days: 90
privacy: PRIVACY.md
na:
  5: Client-only extension with local ring-buffer logger; remote telemetry strictly prohibited by AGENTS.md rule
  6: Client-only extension with no HTTP server
  7: Client-only extension with on-demand user JSON export/import and no server database
  8: Client-only extension; rollback handled via expedited extension store package submission
  9: Client-only extension; network calls use fetch with per-request timeouts and backoff queue
  10: Client-only extension with no server mutation endpoints
  11: Client-only extension with no web server; CSP enforced by browser MV3 runtime
  12: Client-only extension; history capped at 5000 and log buffer capped at 100 entries
---

# Human Gates Register

Manual steps required by project maintainers that cannot be automated by code.

- [ ] 2026-11-11 Register Chrome Web Store developer account and create OAuth client credentials (due: 2026-12-01)
- [ ] 2026-11-11 Register Mozilla AMO account and generate API JWT keys (due: 2026-12-01)
- [ ] 2026-11-11 Configure store secrets in GitHub Actions repository settings (due: 2026-12-01)
