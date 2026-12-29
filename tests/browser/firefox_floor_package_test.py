"""Positive and fail-closed controls for the exact Firefox ZIP handoff."""
import copy
import hashlib
import json
import tempfile
import unittest
import warnings
from pathlib import Path
from zipfile import ZipFile

from firefox_bfcache_proof import read_capture, wait_for_capture
from firefox_package_proof import fingerprint, verify_archive


class FirefoxPackageProofTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.path = Path(self.temp.name) / "extension.zip"
        self.sha = "1" * 40
        self.manifest = json.dumps({
            "manifest_version": 3, "version": "1.0",
            "browser_specific_settings": {"gecko": {"id": "omniscrobbler@shivammahajan.com"}},
        }).encode()
        self.entries = [("manifest.json", self.manifest), ("background.js", b"installed")]
        files = [[name, hashlib.sha256(data).hexdigest()] for name, data in self.entries]
        self.stamp = {"schema": 1, "target": "firefox", "sha": self.sha, "version": "1.0",
                      "files": files, "digest": fingerprint(files)}

    def zip(self, entries=None):
        with warnings.catch_warnings(), ZipFile(self.path, "w") as archive:
            warnings.simplefilter("ignore", UserWarning)
            for name, data in self.entries if entries is None else entries:
                archive.writestr(name, data)
        return self.path

    def test_exact_members(self):
        path = self.zip(list(reversed(self.entries)))
        result = verify_archive(path, self.stamp, self.sha)
        self.assertEqual(result["memberDigest"], self.stamp["digest"])
        self.assertEqual(result["archiveSha256"], hashlib.sha256(path.read_bytes()).hexdigest())
        self.assertEqual(result["members"], 2)

    def test_reject_stale_or_forged_stamp(self):
        path = self.zip()
        for change in ({"sha": "0" * 40}, {"digest": "0" * 64}, {"target": "chrome"}):
            with self.subTest(change=change), self.assertRaises(AssertionError):
                verify_archive(path, {**self.stamp, **change}, self.sha)

    def test_reject_package_substitutions(self):
        for entries in (self.entries[0:1], self.entries * 2,
                        self.entries[0:1] + [("background.js", b"changed")],
                        self.entries + [("../outside", b"extra")]):
            with self.subTest(entries=entries), self.assertRaises(AssertionError):
                verify_archive(self.zip(entries), self.stamp, self.sha)

    def test_reject_path_even_when_attested(self):
        stamp = copy.deepcopy(self.stamp)
        stamp["files"].append(["../outside", hashlib.sha256(b"extra").hexdigest()])
        stamp["digest"] = fingerprint(stamp["files"])
        with self.assertRaisesRegex(AssertionError, "member type or path"):
            verify_archive(self.zip(self.entries + [("../outside", b"extra")]), stamp, self.sha)


class FirefoxBFCacheSnapshotTest(unittest.TestCase):
    def setUp(self):
        self.empty = {"events": [], "sessions": [], "arb": None, "q": 0, "r": 0}
        self.current = {
            **self.empty, "events": [{"one": True}], "sessions": [{"one": True}],
            "arb": {"sessions": [{"observation": {"documentId": "new-epoch"}}]},
        }

    def test_initial_explicit_null_polls_instead_of_throwing_or_passing(self):
        values = iter([self.empty, {**self.empty, "events": [{"one": True}]}, self.current])

        def wait(predicate, stage):
            self.assertEqual(stage, "first-play")
            self.assertIs(predicate(None), False)
            self.assertIs(predicate(None), False)
            return predicate(None)

        self.assertIs(wait_for_capture(wait, lambda: next(values), 1, "first-play"), self.current)

    def test_null_cannot_pass_when_the_expected_row_exists_without_arbitration(self):
        unready = {**self.current, "arb": None}

        def wait(predicate, stage):
            self.assertFalse(predicate(None))
            raise TimeoutError(stage)

        with self.assertRaises(TimeoutError) as caught:
            wait_for_capture(wait, lambda: unready, 1, "first-play")
        self.assertIn("arbitrationSessions=missing", caught.exception.__notes__[0])

    def test_stale_and_missing_or_corrupt_evidence_cannot_pass(self):
        self.assertFalse(read_capture(self.current, 1, different_from="new-epoch"))
        self.assertIs(read_capture(self.current, 1, different_from="old-epoch"), self.current)
        self.assertFalse(read_capture(self.current, 2))
        for invalid in (None, {**self.empty, "q": 1}, {**self.current, "arb": {}}):
            with self.subTest(invalid=invalid), self.assertRaises((AssertionError, KeyError)):
                read_capture(invalid, 1)


if __name__ == "__main__":
    unittest.main()
