"""Positive and fail-closed controls for the exact Firefox ZIP handoff."""
import copy
import hashlib
import json
import tempfile
import unittest
import warnings
from pathlib import Path
from zipfile import ZipFile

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


if __name__ == "__main__":
    unittest.main()
