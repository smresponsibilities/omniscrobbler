#!/usr/bin/env python3
"""Patch only a disposable browser-fixture worktree; never a production checkout."""
import argparse
import subprocess
from pathlib import Path

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("target", choices=("chrome", "firefox"))
args = parser.parse_args()
root = Path.cwd().resolve()
git_entry = root / ".git"
if not git_entry.is_file() or not git_entry.read_text().startswith("gitdir: "):
    raise SystemExit("Refusing to patch outside an isolated Git worktree")
if root.name != "omni-fixture":
    raise SystemExit("Fixture worktree must be named omni-fixture")
if subprocess.check_output(["git", "status", "--porcelain"], text=True).strip():
    raise SystemExit("Fixture worktree is not clean")
if args.target == "chrome":
    p = Path('src/backends/trakt.ts')
    s = p.read_text()
    old = "const BASE = 'https://api.trakt.tv';"
    assert s.count(old) == 1
    p.write_text(s.replace(old, "const BASE = 'http://127.0.0.1:18765';"))
# Redirect fixed provider transports in fixture artifacts only.
for name, old, new in [
    ('src/backends/hardcover.ts', 'https://api.hardcover.app/v1/graphql', 'http://127.0.0.1:18765/hardcover'),
    ('src/backends/anilist.ts', 'https://graphql.anilist.co', 'http://127.0.0.1:18765/anilist'),
    ('src/backends/index.ts', 'https://graphql.anilist.co/', 'http://127.0.0.1:18765/anilist'),
    ('src/core/sync/anilist-runtime.ts', 'https://graphql.anilist.co/', 'http://127.0.0.1:18765/anilist'),
]:
    p = Path(name)
    s = p.read_text()
    assert s.count(old) == 1
    p.write_text(s.replace(old, new))
p = Path('src/core/queue.ts')
s = p.read_text()
old = "caps.endpointKind === 'configured' && config.allowLocalNetwork === true"
assert s.count(old) == 2
p.write_text(s.replace(old, f"({old}) || ['http://127.0.0.1:18765', 'http://127.0.0.1:18765/hardcover', 'http://127.0.0.1:18765/anilist'].includes(raw)"))
# Exact loopback object URL only; never change the production artifact.
for name, old, new in [
    ('src/core/e2ee/sync-engine.ts', 'validateEndpointUrl(input.endpoint)', "validateEndpointUrl(input.endpoint, { allowLocalNetwork: input.endpoint === 'http://127.0.0.1:18765/cs107/object' })"),
    ('src/core/e2ee/sync-engine.ts', "endpoint.protocol !== 'https:' || endpoint.search", "(endpoint.protocol !== 'https:' && endpoint.href !== 'http://127.0.0.1:18765/cs107/object') || endpoint.search"),
    ('src/entrypoints/options/EncryptedHistory.svelte', 'validateEndpointUrl(endpoint)', "validateEndpointUrl(endpoint, { allowLocalNetwork: endpoint === 'http://127.0.0.1:18765/cs107/object' })"),
    ('src/entrypoints/options/EncryptedHistory.svelte', "url.protocol !== 'https:' || url.search", "(url.protocol !== 'https:' && url.href !== 'http://127.0.0.1:18765/cs107/object') || url.search"),
]:
    p = Path(name)
    s = p.read_text()
    assert s.count(old) == 1
    p.write_text(s.replace(old, new))
print("Fixture-only transport patches applied; never publish this artifact.")
