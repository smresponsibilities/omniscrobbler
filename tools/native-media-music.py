#!/usr/bin/env python3
"""Explicit macOS Music-only observation recorder. Requires normal Automation consent."""
import argparse
import json
import math
import os
from pathlib import Path
import subprocess
import sys
import time

PROBE = Path(__file__).with_suffix(".jxa")
MAX_BYTES = 2 * 1024 * 1024


def observation(raw, at):
    if not isinstance(raw, dict):
        return None
    title, artist = raw.get("title"), raw.get("artist")
    position, duration = raw.get("position"), raw.get("duration")
    playing = raw.get("playing")
    if not all(isinstance(x, str) and x.strip() and len(x) <= 500 for x in (title, artist)):
        return None
    if not all(type(x) in (int, float) and math.isfinite(x) for x in (position, duration)):
        return None
    if not 0 <= position <= duration <= 86400 or duration <= 0 or type(playing) is not bool:
        return None
    return dict(version=1, source="music-applescript", app="com.apple.Music",
                title=title, artist=artist, position=position, duration=duration,
                playing=playing, at=at)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", required=True)
    parser.add_argument("--minutes", type=int, default=10)
    parser.add_argument("--allow-capture", action="store_true")
    args = parser.parse_args()
    if sys.platform != "darwin" or not args.allow_capture or not 1 <= args.minutes <= 60:
        parser.error("macOS, explicit --allow-capture and 1–60 minutes required")
    deadline = time.monotonic() + args.minutes * 60
    fd = os.open(args.output, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    count = total = previous = 0
    missing_since = None
    with os.fdopen(fd, "wb") as output:
        while time.monotonic() < deadline:
            try:
                response = subprocess.run(
                    ["/usr/bin/osascript", "-l", "JavaScript", str(PROBE)],
                    check=True, capture_output=True, text=True, timeout=5,
                )
                row = observation(json.loads(response.stdout), int(time.time() * 1000))
            except (subprocess.SubprocessError, ValueError, OSError):
                print("Music automation unavailable or denied; recording stopped.", file=sys.stderr)
                break
            if time.monotonic() >= deadline:
                break
            if row and row["at"] > previous:
                line = (json.dumps(row, ensure_ascii=False, allow_nan=False) + "\n").encode("utf-8")
                if total + len(line) > MAX_BYTES:
                    break
                output.write(line)
                output.flush()
                total += len(line)
                previous = row["at"]
                count += 1
                missing_since = None
            else:
                missing_since = time.monotonic() if missing_since is None else missing_since
                if time.monotonic() - missing_since >= 30:
                    break
            time.sleep(min(5, max(0, deadline - time.monotonic())))
    if not count:
        raise SystemExit("No eligible Music observations recorded.")
    print(f"Recorded {count} native observations.")


if __name__ == "__main__":
    main()
