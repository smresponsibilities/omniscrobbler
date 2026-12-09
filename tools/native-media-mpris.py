#!/usr/bin/env python3
"""Explicit single-player MPRIS observation recorder (Linux, playerctl).
No network, browser data, credentials, or auto submission. Run in foreground.
"""
import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import time

MAX_BYTES = 2 * 1024 * 1024


def query(player, args):
    return subprocess.run(
        ["playerctl", "--player", player, *args],
        check=True, capture_output=True, text=True, timeout=3,
    ).stdout.strip()


def sample(player):
    # Reject ambiguous name matching, and discard a sample if the track/status
    # changes across the metadata and position reads.
    names = subprocess.run(["playerctl", "--list-all"], check=True,
                           capture_output=True, text=True, timeout=3).stdout.splitlines()
    if names.count(player) != 1:
        return None
    before = query(player, ["metadata", "mpris:trackid"])
    status = query(player, ["status"])
    artist = query(player, ["metadata", "xesam:artist"])
    title = query(player, ["metadata", "xesam:title"])
    position = float(query(player, ["position"]))
    duration = int(query(player, ["metadata", "mpris:length"])) / 1_000_000
    if before != query(player, ["metadata", "mpris:trackid"]) or status != query(player, ["status"]):
        return None
    if status not in ("Playing", "Paused", "Stopped") or not artist or not title:
        return None
    if not 0 <= position <= duration <= 86400 or duration <= 0:
        return None
    # Never persist MPRIS track object paths, URLs, filenames or album art.
    if len(artist) > 500 or len(title) > 500:
        return None
    return dict(version=1, source="mpris", app=player, title=title, artist=artist,
                position=position, duration=duration, playing=status=="Playing",
                at=int(time.time()*1000))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--player", required=True, help="Exact playerctl --list-all entry")
    parser.add_argument("--output", required=True, help="New local JSONL file")
    parser.add_argument("--minutes", type=int, default=10)
    parser.add_argument("--allow-capture", action="store_true")
    args = parser.parse_args()
    if not args.allow_capture or not 1 <= args.minutes <= 60:
        parser.error("Explicit --allow-capture and 1–60 minutes required")
    if not re.fullmatch(r"[a-zA-Z0-9_.-]{1,150}", args.player) or not shutil.which("playerctl"):
        parser.error("Invalid player or playerctl unavailable")
    # Browser sessions already have a dedicated browser writer.
    if re.search(r"chrome|chromium|firefox|brave|edge|opera|vivaldi|browser", args.player, re.I):
        parser.error("Browser players excluded from this native-only pilot")
    deadline = time.monotonic() + args.minutes * 60
    fd = os.open(args.output, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as out:
        total = 0
        while time.monotonic() < deadline:
            try:
                row = sample(args.player)
                if row:
                    line = json.dumps(row, ensure_ascii=False, allow_nan=False) + "\n"
                    size = len(line.encode("utf-8"))
                    if total + size > MAX_BYTES:
                        break
                    out.write(line)
                    out.flush()
                    total += size
            except (subprocess.SubprocessError, ValueError, OSError):
                # Missing player or broken session ends the recording. Never switch players.
                print("Player unavailable; recording stopped.", file=sys.stderr)
                break
            time.sleep(min(5, max(0, deadline - time.monotonic())))


if __name__ == "__main__":
    main()
