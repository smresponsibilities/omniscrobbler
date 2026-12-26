"""Stage a bounded, exact Chromium release archive for a disposable developer reload."""
import hashlib
import json
import re
import stat
import sys
from pathlib import Path, PurePosixPath
from zipfile import ZipFile

SHA = re.compile("[0-9a-f]{40}")
DIGEST = re.compile("[0-9a-f]{64}")
MAX_SIZE = 32 * 1024 * 1024


def digest(value):
    return hashlib.sha256(value).hexdigest()


def stage(archive, stamp, expected, target):
    assert SHA.fullmatch(expected) and stamp["sha"] == expected
    assert stamp["schema"] == 1 and stamp["target"] == "chrome"
    assert not target.exists() and archive.stat().st_size <= MAX_SIZE
    files = stamp["files"]
    assert 0 < len(files) <= 128 and len(dict(files)) == len(files)
    assert all(DIGEST.fullmatch(value) for _, value in files)
    assert digest(json.dumps(files, ensure_ascii=False, separators=(",", ":")).encode()) == stamp["digest"]
    with ZipFile(archive) as package:
        members = package.infolist()
        names = [entry.filename for entry in members]
        assert len(names) == len(set(names)) and set(names) == set(dict(files)), "Wrong ZIP inventory"
        assert sum(entry.file_size for entry in members) <= MAX_SIZE, "Unsafe expanded package"
        for entry in members:
            name = entry.filename
            path = PurePosixPath(name)
            assert (not entry.is_dir() and not path.is_absolute() and path.parts
                    and all(part not in (".", "..") for part in path.parts)
                    and name == path.as_posix() and not any(c in name for c in ("\\", ":", "\x00"))
                    and stat.S_IFMT(entry.external_attr >> 16) in (0, stat.S_IFREG)
                    ), "Unsafe ZIP path or member type"
        proved = {name: package.read(name) for name, value in files}
        assert all(digest(proved[name]) == value for name, value in files), "Wrong ZIP member bytes"
        manifest = json.loads(proved["manifest.json"])
        assert manifest["manifest_version"] == 3 and manifest["version"] == stamp["version"]
    target.mkdir()
    for name, data in proved.items():
        path = target / name
        path.parent.mkdir(exist_ok=True, parents=True)
        with path.open("xb") as output:
            output.write(data)
    with archive.open("rb") as source:
        archive_sha = hashlib.file_digest(source, "sha256").hexdigest()
    return {"sha": expected, "archiveSha256": archive_sha, "memberDigest": stamp["digest"],
            "members": len(files), "extensionVersion": stamp["version"]}


if __name__ == "__main__":
    archive, stamp, expected, dest = sys.argv[1:]
    assert sys.flags.optimize == 0, "Do not disable package validation"
    print(json.dumps(stage(Path(archive), json.loads(Path(stamp).read_text()), expected, Path(dest))))
