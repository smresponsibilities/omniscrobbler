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
on_exit() {
  local status=$?
  if (( status != 0 )); then
    echo "Native MPRIS fixture failed (exit $status)" >&2
    playerctl --list-all > "$out/players-at-failure.txt" 2>&1 || true
    for log in "$out/plugin-package-files.txt" "$out/mpv.log" "$out/mpv-console.log" "$out/recorder.log"; do
      if [[ -f "$log" ]]; then tail -n 80 "$log" >&2; fi
    done
  fi
  cleanup
}
trap on_exit EXIT
ffmpeg -hide_banner -loglevel error -f lavfi -i sine=frequency=440:sample_rate=44100 \
  -t 120 -metadata title='Omni fixture track' -metadata artist='Omni fixture artist' \
  -c:a libmp3lame "$tmp/fixture.mp3"
dpkg -L mpv-mpris > "$out/plugin-package-files.txt"
# Debian-derived packages may ship both a symlink and its target.
# Require exactly one unique readable canonical plugin, not one package path.
mapfile -t plugins < <(
  while IFS= read -r candidate; do
    if [[ "$candidate" == */mpris.so && -r "$candidate" ]]; then
      realpath -e "$candidate"
    fi
  done < "$out/plugin-package-files.txt" | sort -u
)
if (( ${#plugins[@]} != 1 )); then
  printf 'Expected one unique MPRIS plugin; found %s\n' "${#plugins[@]}" >&2
  exit 1
fi
plugin="${plugins[0]}"
printf '%s\n' "$plugin" > "$out/plugin-path.txt"
mpv --no-config --load-scripts=no --vo=null --ao=null --script="$plugin" \
  --msg-level=cplayer=debug,mpris=trace --log-file="$out/mpv.log" \
  --input-ipc-server="$tmp/mpv.sock" "$tmp/fixture.mp3" \
  > "$out/mpv-console.log" 2>&1 &
player_pid=$!
player=
for attempt in $(seq 1 40); do
  if ! kill -0 "$player_pid" 2>/dev/null; then
    echo "mpv exited before readiness" >&2
    exit 1
  fi
  player="$(playerctl --list-all 2>/dev/null || true)"
  if [[ -S "$tmp/mpv.sock" ]] && [[ "$player" =~ ^mpv([.][a-zA-Z0-9_.-]+)?$ ]] && \
    [[ "$(playerctl --player "$player" metadata xesam:title 2>/dev/null || true)" == 'Omni fixture track' ]]; then
    break
  fi
  player=
  sleep 0.5
done
if [[ -z "$player" ]]; then
  echo "Timed out waiting for exactly one tagged mpv MPRIS session" >&2
  exit 1
fi
printf "%s\n" "$player" > "$out/player-ready.txt"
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
