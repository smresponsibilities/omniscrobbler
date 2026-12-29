"""Match a Firefox ZIP, then the installed extension, to an exact build stamp."""
import hashlib
import json
import re
import stat
from pathlib import PurePosixPath
from zipfile import ZipFile

ADDON_ID = "omniscrobbler@shivammahajan.com"
HEX_SHA = re.compile(r"[0-9a-f]{40}")
HEX_HASH = re.compile(r"[0-9a-f]{64}")


def fingerprint(pairs):
    return hashlib.sha256(
        json.dumps(pairs, ensure_ascii=False, separators=(",", ":")).encode()
    ).hexdigest()


def verify_archive(archive, stamp, source_sha):
    assert HEX_SHA.fullmatch(source_sha), "Expected exact source commit"
    assert stamp["schema"] == 1 and stamp["target"] == "firefox", "Wrong stamp schema or target"
    assert stamp["sha"] == source_sha, "Build stamp names another commit"
    files = stamp["files"]
    assert isinstance(files, list) and files, "Missing member inventory"
    expected = dict(files)
    assert len(expected) == len(files), "Duplicate stamp member"
    assert all(HEX_HASH.fullmatch(value) for value in expected.values()), "Invalid member hash"
    assert stamp["digest"] == fingerprint(files), "Build stamp digest mismatch"
    with ZipFile(archive) as package:
        members = package.infolist()
        names = [entry.filename for entry in members]
        assert len(names) == len(set(names)), "Duplicate Firefox archive member"
        for entry in members:
            name = entry.filename
            path = PurePosixPath(name)
            assert (not entry.is_dir() and not path.is_absolute() and path.parts
                    and all(part not in (".", "..") for part in path.parts)
                    and path.as_posix() == name and "\\" not in name
                    and stat.S_IFMT(entry.external_attr >> 16) in (0, stat.S_IFREG)
                    ), "Unexpected Firefox archive member type or path"
        assert set(names) == set(expected), "Firefox archive member inventory mismatch"
        for path, digest in files:
            assert hashlib.sha256(package.read(path)).hexdigest() == digest, (
                "Firefox archive member bytes mismatch: " + path
            )
        manifest = json.loads(package.read("manifest.json"))
    assert manifest["manifest_version"] == 3 and manifest["version"] == stamp["version"]
    assert manifest["browser_specific_settings"]["gecko"]["id"] == ADDON_ID
    with archive.open("rb") as data:
        archive_sha = hashlib.file_digest(data, "sha256").hexdigest()
    return {
        "sha": source_sha, "archiveSha256": archive_sha, "memberDigest": stamp["digest"],
        "members": len(files), "extensionVersion": manifest["version"],
    }


def verify_served_package(driver, files):
    readback = driver.execute_async_script("""
        const paths=arguments[0], done=arguments[arguments.length-1];
        (async()=>{
          const pairs=[];
          for(const path of paths){
            const url=browser.runtime.getURL(path);
            const res=await fetch(url,{cache:'no-store',redirect:'error'});
            if(!res.ok || res.url!==url) throw new Error('Unexpected extension response');
            const digest=await crypto.subtle.digest('SHA-256',await res.arrayBuffer());
            pairs.push([path,Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('')]);
          }
          return {id:browser.runtime.id,pairs};
        })().then(done,()=>done(null));
    """, [path for path, _ in files])
    assert readback == {"id": ADDON_ID, "pairs": files}, "Installed Firefox runtime bytes differ"
