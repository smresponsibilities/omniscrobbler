"""Bounded, redacted browser-failure evidence for the disposable Firefox 140 fixture."""
from contextlib import contextmanager
import json
from pathlib import Path
import re
import sys
from tempfile import TemporaryDirectory

EVENT = "omniscrobbler-open-tab-outcome"
CATEGORIES = (
    "attempt", "no-scopes", "query-empty", "query-results", "query-unavailable",
    "recheck", "scope-no-longer-authorized", "tab-out-of-scope", "tab-matched",
    "tab-unstable", "injection-attempt", "injection-resolved", "injection-empty-result",
    "injection-result-error", "injection-host-permission", "injection-rejected",
)

TAIL = (
    ("script-syntax-error", re.compile(r"\bSyntaxError\b", re.I)),
    ("script-reference-error", re.compile(r"\bReferenceError\b", re.I)),
    ("script-type-error", re.compile(r"\bTypeError\b", re.I)),
    ("script-security-error", re.compile(r"\bSecurityError\b", re.I)),
    ("host-permission-error", re.compile(r"missing host permission|cannot access the contents", re.I)),
    ("content-security-policy", re.compile(r"content.security.policy|NS_ERROR_CSP", re.I)),
    ("process-crash", re.compile(r"process (?:crash|exited)|crash report", re.I)),
    ("existing-profile", re.compile(r"profile.*(?:locked|in use)", re.I)),
    ("marionette-disconnected", re.compile(r"marionette.*(?:disconnect|failed)|failed to decode response", re.I)),
)


def watch_open_tab_outcomes(realm):
    assert realm.evaluate("""(() => {
      if (location.protocol !== 'moz-extension:') return false;
      const counts = Object.fromEntries(CATEGORIES.map(category => [category, 0]));
      document.addEventListener(EVENT, ({ detail }) => {
        if (typeof detail === 'string' && Object.hasOwn(counts, detail)) {
          counts[detail] = Math.min(counts[detail] + 1, 999);
        }
      });
      window.__omniFixtureOpenTabCounts = counts;
      return true;
    })()""".replace("CATEGORIES", json.dumps(CATEGORIES)).replace("EVENT", json.dumps(EVENT)))


def read_open_tab_outcomes(realm):
    result = json.loads(realm.evaluate("JSON.stringify(window.__omniFixtureOpenTabCounts)"))
    return {label: min(999, value) for label in CATEGORIES
            for value in [result.get(label, 0)] if type(value) is int and value >= 0}


def sanitized_driver_tail(file):
    if not file.is_file():
        return []
    with file.open("rb") as source:
        source.seek(max(0, file.stat().st_size - 32_768))
        last_lines = source.read(32_768).decode("utf-8", errors="replace").splitlines()[-80:]
    return [label for line in last_lines
            for label in [next((kind for kind, pattern in TAIL if pattern.search(line)), None)]
            if label is not None][-12:]


@contextmanager
def stock_firefox_driver_log(enabled):
    if not enabled:
        yield None
        return
    with TemporaryDirectory(prefix="omni-firefox-driver-") as directory:
        path = Path(directory, "driver.log")
        try:
            yield str(path)
        except Exception:
            # The disposable raw driver file is never printed or uploaded.
            print("Firefox 140 driver failure tail (categories only): "
                  + json.dumps(sanitized_driver_tail(path)), file=sys.stderr)
            raise
