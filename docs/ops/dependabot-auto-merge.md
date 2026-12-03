# Dependabot merge gate

The trusted default-branch workflow `.github/workflows/dependabot-auto-merge.yml` reacts to completed CI pull request runs. It does not require the repository's native auto-merge toggle. It never checks out PR code or uses a PAT.

Eligible PR: genuine Dependabot bot, same repository, master, open, non-draft, exact tested head and base, successful check job with all six named steps, only dependency manifests or existing CI/release action version lines. Changed or ambiguous inputs fail closed. A conflicting or stale-base PR needs a fresh rebase and CI. The REST merge request pins the head SHA; the base is re-read immediately before merging. Configure strict required CI checks in branch protection to eliminate the residual concurrent base-change race; the connector cannot change repository protection settings. A merge performed using GITHUB_TOKEN may not trigger another push workflow; the tested PR merge result is the gate.

Major dependency upgrades and action version changes are included in the requested auto-update policy, subject to these checks. Green CI is not a supply-chain security guarantee. The automation itself is not exercised until a qualifying CI completion occurs on the default branch. Inspect the Actions log for skip/failure/merge results. Never add broad write permissions to the untrusted CI workflow.
