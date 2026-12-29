"""Negative package controls do not require an installed browser."""
import importlib.util
import json
import tempfile
import unittest
import warnings
from pathlib import Path
from zipfile import ZipFile, ZipInfo

source = Path(__file__).with_name("chromium-zip-stage.py")
spec = importlib.util.spec_from_file_location("chromium_stage", source)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class StageTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="omni-chromium-zip-stage-")
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.archive = self.root / "candidate.zip"
        self.dest = self.root / "extension"
        self.sha = "a" * 40
        self.rows = {
            "manifest.json": b'{"manifest_version":3,"version":"1.0.0"}',
            "assets/fixture.js": b"// synthetic locally checked payload",
        }

    def inputs(self, rows=None, extra=None):
        values = self.rows if rows is None else rows
        with ZipFile(self.archive, "w") as package:
            for name, data in values.items():
                package.writestr(name, data)
            if extra:
                with warnings.catch_warnings():
                    warnings.simplefilter("ignore", UserWarning)
                    package.writestr(*extra)
        files = [[name, module.digest(data)] for name, data in sorted(values.items())]
        receipt = module.digest(json.dumps(files, separators=(",", ":")).encode())
        return dict(schema=1, target="chrome", version="1.0.0", sha=self.sha,
                    files=files, digest=receipt)

    def attempt(self, stamp, sha=None):
        return module.stage(self.archive, stamp, sha or self.sha, self.dest)

    def test_exact_bytes_and_identity(self):
        result = self.attempt(self.inputs())
        self.assertEqual(result["members"], 2)
        self.assertEqual(result["sha"], self.sha)
        self.assertEqual(result["archiveSha256"], module.digest(self.archive.read_bytes()))
        self.assertEqual((self.dest / "assets/fixture.js").read_bytes(), self.rows["assets/fixture.js"])

    def test_untrusted_source_or_target_fails_without_write(self):
        actual = self.inputs()
        for invalid, sha in [({**actual, "target": "firefox"}, self.sha), (actual, "b" * 40)]:
            with self.assertRaises(AssertionError):
                self.attempt(invalid, sha)
            self.assertFalse(self.dest.exists())

    def test_altered_member_fails_even_with_same_inventory(self):
        stamp = self.inputs()
        self.inputs({**self.rows, "assets/fixture.js": b"altered bytes"})
        with self.assertRaisesRegex(AssertionError, "Wrong ZIP member bytes"):
            self.attempt(stamp)
        self.assertFalse(self.dest.exists())

    def test_duplicate_member_fails(self):
        with self.assertRaisesRegex(AssertionError, "Wrong ZIP inventory"):
            self.attempt(self.inputs(extra=("manifest.json", self.rows["manifest.json"])))
        self.assertFalse(self.dest.exists())

    def test_traversal_absolute_and_symlink_are_not_extracted(self):
        for name in ("../escape", "/absolute", "x\\escape", "C:escape"):
            with self.assertRaisesRegex(AssertionError, "Unsafe ZIP path"):
                self.attempt(self.inputs({**self.rows, name: b"unsafe"}))
            self.assertFalse(self.dest.exists())
        link = ZipInfo("assets/fixture.js")
        link.create_system = 3
        link.external_attr = 0o120777 << 16
        stamp = self.inputs()
        with ZipFile(self.archive, "w") as package:
            package.writestr("manifest.json", self.rows["manifest.json"])
            package.writestr(link, self.rows["assets/fixture.js"])
        with self.assertRaisesRegex(AssertionError, "Unsafe ZIP path"):
            self.attempt(stamp)
        self.assertFalse(self.dest.exists())


if __name__ == "__main__":
    unittest.main()
