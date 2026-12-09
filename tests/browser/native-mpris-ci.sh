#!/usr/bin/env bash
# Run only inside a fresh dbus-run-session on a disposable Linux runner.
set -euo pipefail
out="${1:?evidence directory required}"
mkdir -p "$out"
tmp="$(mktemp -d)"
player_pid=
capture_pid=
cleanup() {
  if [[ -n "$capture_pid" ]]; then kill "$capture_pid" 2>/dev/null || true; fi
  if [[ -n "$player_pid" ]]; then kill "$player_pid" 2>/dev/null || true; fi
  rm -rf "$tmp"
}
trap cleanup EXIT
ffmpeg -hide_banner -loglevel error -f lavfi -i sine=frequency=440:sample_rate=44100 \
  -t 120 -metadata title='Omni fixture track' -metadata artist='Omni fixture artist' \
  -c:a libmp3lame "$tmp/fixture.mp3"
plugin="$(dpkg -L mpv-mpris | grep '/mpris\.so$')"
mpv --no-config --no-video --ao=null --no-terminal --script="$plugin" \
  "$tmp/fixture.mp3" > "$out/mpv.log" 2>&1 &
player_pid=$!
player=
for attempt in $(seq 1 40); do
  player="$(playerctl --list-all 2>/dev/null || true)"
  if [[ "$player" =~ ^mpv([.][a-zA-Z0-9_.-]+)?$ ]] && \
    [[ "$(playerctl --player "$player" metadata xesam:title 2>/dev/null || true)" == 'Omni fixture track' ]]; then
    break
  fi
  player=
  sleep 0.5
done
test -n "$player"
python3 tools/native-media-mpris.py --player "$player" --output "$out/observations.jsonl" \
  --minutes 1 --allow-capture > "$out/recorder.log" 2>&1 &
capture_pid=$!
sleep 12
playerctl --player "$player" pause
sleep 12
playerctl --player "$player" position 40
playerctl --player "$player" play
wait "$capture_pid"
capture_pid=
python3 - "$out/observations.jsonl" <<'PY'
import json
import pathlib
import sys
p = pathlib.Path(sys.argv[1])
rows = [json.loads(line) for line in p.read_text().splitlines()]
assert 6 <= len(rows) <= 15, len(rows)
assert all(set(r) == {"version", "source", "app", "title", "artist", "position", "duration", "playing", "at"} for r in rows)
assert all(r["source"] == "mpris" and r["version"] == 1 for r in rows)
assert len({r["app"] for r in rows}) == 1
assert all(r["title"] == "Omni fixture track" and r["artist"] == "Omni fixture artist" for r in rows)
assert all(0 <= r["position"] <= r["duration"] <= 121 for r in rows)
assert any(not r["playing"] for r in rows)
assert any(r["playing"] and r["position"] < 30 for r in rows)
assert any(r["playing"] and r["position"] >= 40 for r in rows)
assert all(a["at"] < b["at"] for a, b in zip(rows, rows[1:]))
print(f"PASS real mpv / D-Bus / playerctl capture: {len(rows)} observations, pause, seek, resume")
PY
