"""Export in one exact Firefox package; review and restore in a separate profile."""
import csv
import hashlib
import json
import os
import re
import tempfile
from contextlib import contextmanager
from pathlib import Path
from zipfile import ZipFile

from selenium import webdriver
from selenium.common.exceptions import TimeoutException
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service
from selenium.webdriver.support.ui import WebDriverWait

from firefox_package_proof import ADDON_ID, verify_archive, verify_served_package

BACKUP = "//section[./h2[normalize-space()='Backup'] or ./div/h2[normalize-space()='Backup']]"
TITLES = ["Previous package History fixture", "Candidate package History fixture"]
QUIET = {"queue": 0, "receipts": 0, "sessions": 0, "grants": []}


def load_package(prefix):
    path = Path(os.environ[prefix + "_ARCHIVE"]).resolve(strict=True)
    stamp = json.loads(Path(os.environ[prefix + "_STAMP"]).read_text())
    return path, stamp, verify_archive(path, stamp, os.environ[prefix + "_SHA"])


def wait(driver, condition):
    return WebDriverWait(driver, 15).until(condition)


def click(driver, title, scope=""):
    xpath = scope + "//button[normalize-space()=" + json.dumps(title) + "]"
    wait(driver, lambda d: next(
        (b for b in d.find_elements(By.XPATH, xpath) if b.is_displayed() and b.is_enabled()),
        False,
    )).send_keys(Keys.ENTER)


def text(driver, expected, scope=BACKUP):
    try:
        wait(driver, lambda d: expected in d.find_element(By.XPATH, scope).text)
    except TimeoutException as error:
        status = [node.text for node in driver.find_elements(By.XPATH, scope +
                  "//*[(@role='alert' or @role='status')]") if node.is_displayed()]
        raise AssertionError(f"Missing {expected!r}; visible fixture statuses: {status!r}") from error


def history(driver):
    result = driver.execute_async_script("""
      const done=arguments[arguments.length-1];
      (async()=>{
        if (!(await indexedDB.databases()).some(x=>x.name==='omniscrobbler-ledger')) return null;
        const db=await new Promise((yes,no)=>{
          const open=indexedDB.open('omniscrobbler-ledger');
          open.onsuccess=()=>yes(open.result);open.onerror=()=>no(open.error);
        });
        try{
          const permission=await browser.permissions.getAll();
          return await new Promise((yes,no)=>{
            const tx=db.transaction(['events','queue','receipts','sessions','meta']);
            const events=tx.objectStore('events').getAll(), queue=tx.objectStore('queue').count(),
              receipts=tx.objectStore('receipts').count(),sessions=tx.objectStore('sessions').count(),
              migration=tx.objectStore('meta').get('migrationVersion');
            tx.oncomplete=()=>yes(migration.result?.value===1?{
              events:events.result,queue:queue.result,receipts:receipts.result,sessions:sessions.result,
              grants:permission.origins.sort(),
            }:null);
            tx.onabort=()=>no(tx.error);
          });
        }finally{db.close();}
      })().then(done,()=>done({error:true}));
    """)
    if result is None:
        return None
    assert {key: value for key, value in result.items() if key != "events"} == QUIET, (
        "The interchange case must not make provider work or add a host grant"
    )
    return {event["id"]: event for event in result["events"]}


def options_page(driver):
    driver.set_context("chrome")
    try:
        return driver.execute_script("""
          const {ExtensionParent}=ChromeUtils.importESModule('resource://gre/modules/ExtensionParent.sys.mjs');
          const extension=ExtensionParent.GlobalManager.getExtension(arguments[0]);
          if (!extension?.temporarilyInstalled) throw new Error('Disposable test installation required');
          return new URL('options.html',extension.baseURI.spec).href;
        """, ADDON_ID)
    finally:
        driver.set_context("content")


@contextmanager
def installed(package, profile, downloads, legacy=None):
    archive, stamp, proof = package
    profile.mkdir()
    downloads.mkdir()
    opts = Options()
    opts.binary_location = os.environ["FIREFOX_BINARY"]
    for arg in ("-headless", "-profile", str(profile)):
        opts.add_argument(arg)
    # No web origins or provider connections are needed to exercise local file transfer.
    opts.set_preference("network.proxy.type", 1)
    for scheme in ("http", "ssl"):
        opts.set_preference("network.proxy." + scheme, "127.0.0.1")
        opts.set_preference("network.proxy." + scheme + "_port", 1)
    opts.set_preference("network.proxy.no_proxies_on", "")
    opts.set_preference("network.proxy.failover_direct", False)
    opts.set_preference("browser.download.folderList", 2)
    opts.set_preference("browser.download.dir", str(downloads))
    opts.set_preference("browser.download.useDownloadDir", True)
    opts.set_preference("browser.helperApps.neverAsk.saveToDisk", "application/json,text/csv")
    opts.set_preference("browser.download.alwaysOpenPanel", False)
    opts.set_preference("browser.download.always_ask_before_handling_new_types", False)
    def open_browser():
        service = Service(executable_path=os.environ["GECKODRIVER"],
                          service_args=["--allow-system-access"])
        return webdriver.Firefox(options=opts, service=service)

    if legacy is not None:
        with open_browser() as driver:
            assert Path(driver.capabilities["moz:profile"]).resolve() == profile.resolve()
            assert driver.capabilities["browserVersion"] == os.environ["E2_EXPECTED_FIREFOX_VERSION"]
            # Local synthetic predecessor with the same identity, a minimal event page and no host grants.
            seed = profile.parent / "legacy-storage-seed.zip"
            with ZipFile(seed, "x") as old:
                old.writestr("manifest.json", json.dumps({
                    "name": "Legacy History fixture", "manifest_version": 3, "version": "0.9.99",
                    "permissions": ["storage"], "options_ui": {"page": "options.html"},
                    "background": {"scripts": ["background.js"]},
                    "browser_specific_settings": {"gecko": {"id": ADDON_ID,
                        "data_collection_permissions": {"required": ["none"]}}},
                }))
                old.writestr("options.html", "<!doctype html><title>Legacy fixture</title>")
                old.writestr("background.js", """
                  browser.runtime.onMessage.addListener(message => {
                    if (message !== 'legacy-storage-seed') return;
                    return Promise.resolve('old-event-page-ready');
                  });
                """)
            assert driver.install_addon(str(seed), temporary=True) == ADDON_ID
            driver.get(options_page(driver))
            assert driver.execute_async_script("""
              const done=arguments[arguments.length-1];
              browser.storage.local.set(arguments[0]).then(()=>
                browser.runtime.sendMessage('legacy-storage-seed')).then(done,()=>done(false));
            """, legacy) == "old-event-page-ready"

    # An ordinary browser restart preserves the legacy profile but avoids the developer
    # runtime's unrelated same-process hot replacement rules for a synthetic predecessor.
    with open_browser() as driver:
        assert Path(driver.capabilities["moz:profile"]).resolve() == profile.resolve()
        assert driver.capabilities["browserVersion"] == os.environ["E2_EXPECTED_FIREFOX_VERSION"]
        driver.set_script_timeout(8)
        assert driver.install_addon(str(archive), temporary=True) == ADDON_ID
        page = options_page(driver)
        driver.get(page + "#history")
        verify_served_package(driver, stamp["files"])
        if legacy is None:
            wait(driver, lambda d: history(d) is not None)
            assert history(driver) == {}, "A fresh profile must not inherit any prior History"
        yield driver, page
        verify_served_package(driver, stamp["files"])
        assert verify_archive(archive, stamp, proof["sha"]) == proof


def add_entry(driver, title):
    before = history(driver)
    click(driver, "Add manual entry")
    wait(driver, lambda d: d.find_element(By.CSS_SELECTOR, '[aria-label="Manual title"]')).send_keys(title)
    click(driver, "Save manual entry")
    text(driver, "Manual entry saved locally.", "//body")
    current = wait(driver, lambda d: (rows if len(rows := history(d)) == len(before) + 1 else False))
    assert all(current[ix] == row for ix, row in before.items())
    created = next(row for ix, row in current.items() if ix not in before)
    assert created["state"]["rawTitle"] == title
    assert created["status"] == "pending" and not created.get("destinationIds")
    return created


def record_map(rows):
    return {ix: (row["state"]["rawTitle"], row["createdAt"], row["state"].get("url", ""))
            for ix, row in rows.items()}


def exported(driver, page, downloads, expected):
    driver.get(page + "#preferences")
    click(driver, "Export restorable backup", BACKUP)
    text(driver, "Exported " + str(len(expected)) + " entries.")
    manifest_name = driver.find_element(
        By.XPATH, BACKUP + "//button[normalize-space()='Download manifest']"
    ).get_attribute("title")
    assert re.fullmatch(r"[a-zA-Z0-9.-]+\.json", manifest_name)
    click(driver, "Download manifest", BACKUP)
    manifest_path = downloads / manifest_name
    wait(driver, lambda d: manifest_path.is_file() and not list(downloads.glob("*.part")))
    manifest = json.loads(manifest_path.read_text())
    assert manifest["format"] == "portable-backup-v2-chain" and len(manifest["parts"]) == 1
    descriptor = manifest["parts"][0]
    assert re.fullmatch(r"[a-zA-Z0-9.-]+\.json", descriptor["filename"])
    part = downloads / descriptor["filename"]
    wait(driver, lambda d: part.is_file() and not list(downloads.glob("*.part")))
    data = part.read_bytes()
    fingerprint = hashlib.sha256(data).hexdigest()
    assert len(data) == descriptor["bytes"] and fingerprint == descriptor["sha256"]
    payload = json.loads(data)
    assert payload["version"] == 2 and payload["credentialStoresIncluded"] is False
    assert set(payload["store"]) == {"history"}
    assert record_map({row["id"]: row for row in payload["store"]["history"]}) == record_map(expected)
    assert history(driver) == expected, "Export modified the authoring profile"
    return manifest_path, part, fingerprint


def verify_file(driver, part):
    driver.find_element(By.XPATH, BACKUP + "//label[contains(@class,'import')]//input").send_keys(str(part))


def verify_chain(driver, manifest, part):
    for label, path in (("Multipart manifest", manifest), ("All numbered backup parts", part)):
        driver.find_element(By.XPATH, BACKUP + "//label[contains(normalize-space(.)," +
                            json.dumps(label) + ")]//input").send_keys(str(path))
    click(driver, "Verify backup and preview", BACKUP)


def restore(driver, page, manifest, part, old_rows, before, show_negative=False):
    driver.get(page + "#preferences")
    if show_negative:
        verify_file(driver, part)
        text(driver, "Nothing has been restored.")
        assert history(driver) == before
        click(driver, "Discard file preview", BACKUP)
        text(driver, "History did not change.")
        assert history(driver) == before

        wrong = part.parent / "wrong" / part.name
        wrong.parent.mkdir()
        original = part.read_bytes()
        marker = TITLES[0].encode()
        changed = original.replace(marker, b"X" + marker[1:], 1)
        assert changed != original and len(changed) == len(original)
        wrong.write_bytes(changed)
        verify_chain(driver, manifest, wrong)
        text(driver, "Archive part digest mismatch")
        assert history(driver) == before, "Invalid exported part partially restored"
        # Selenium appends on a populated multiple-file input. A real reload clears
        # the rejected selection before choosing the unmodified download again.
        driver.refresh()
        assert history(driver) == before

    verify_chain(driver, manifest, part)
    text(driver, f"{len(old_rows)} new entries;")
    text(driver, "Nothing has been restored.")
    assert history(driver) == before, "Verification changed persistent History"
    click(driver, "Restore verified backup", BACKUP)
    wait(driver, lambda d: len(history(d)) == len(old_rows) + len(before))
    driver.refresh()
    after = wait(driver, history)
    assert set(after) == set(old_rows) | set(before)
    assert all(after[ix] == row for ix, row in before.items())
    assert record_map(after) == record_map({**before, **old_rows})
    assert all(row["status"] == "pending" and not row.get("destinationIds") for row in after.values())
    verify_chain(driver, manifest, part)
    text(driver, f"{len(old_rows)} already present.")
    assert not driver.find_elements(By.XPATH, BACKUP + "//button[normalize-space()='Restore verified backup']")
    assert history(driver) == after, "Duplicate verification rewrote existing rows"
    driver.get(page + "#history")
    for title, _, _ in record_map(after).values():
        text(driver, title, "//body")
    return after


def run():
    previous = load_package("E2_PRIOR_FIREFOX")
    current = load_package("E2_CANDIDATE_FIREFOX")
    assert previous[2]["sha"] != current[2]["sha"]
    assert previous[2]["memberDigest"] != current[2]["memberDigest"]
    with tempfile.TemporaryDirectory(prefix="omni-firefox-backup-interchange-") as folder:
        root = Path(folder)
        source, target, final = (root / area for area in ("previous", "candidate", "previous-fresh"))
        with installed(previous, source, root / "first-downloads") as (driver, page):
            first = add_entry(driver, TITLES[0])
            first_rows = {first["id"]: first}
            manifest, part, first_digest = exported(driver, page, root / "first-downloads", first_rows)
        print("PASS previous installed package export and manifest digest", flush=True)
        with installed(current, target, root / "second-downloads") as (driver, page):
            second = add_entry(driver, TITLES[1])
            assert first["id"] != second["id"], "The independent profiles reused an identifier"
            merged = restore(driver, page, manifest, part, first_rows, {second["id"]: second}, show_negative=True)
            manifest, part, second_digest = exported(driver, page, root / "second-downloads", merged)
        print("PASS candidate restored the previous package backup and exported the merged rows", flush=True)
        with installed(previous, final, root / "final-downloads") as (driver, page):
            assert len(restore(driver, page, manifest, part, merged, {})) == 2

    receipt = {
        "schema": 1, "status": "PASS", "scope": "exact-firefox-zips-native-file-backup-interchange",
        "previous": previous[2], "candidate": current[2],
        "browserVersion": os.environ["E2_EXPECTED_FIREFOX_VERSION"],
        "artifactSource": "real-firefox-download-from-installed-extension", "profiles": 3,
        "sameManifestVersion": previous[2]["extensionVersion"] == current[2]["extensionVersion"],
        "backupFormat": 2, "oldToNew": True, "newToOld": True, "beforeConfirmNoWrites": True,
        "cancelNoWrites": True, "tamperedPartRejected": True, "duplicateIdsPreserved": True,
        "finalHistoryRows": 2, "queueRows": 0, "deliveryReceipts": 0, "hostGrants": 0,
        "oldExportSha256": first_digest, "newExportSha256": second_digest,
        "storeSigned": False, "userData": False,
    }
    with Path(os.environ["E2_FIREFOX_RELEASE_REPORT"]).open("x") as report:
        json.dump(receipt, report, indent=2)
        report.write("\n")
    print("PASS real exact Firefox ZIP backup transfer both directions", flush=True)


def portable_fixture(id_, title, url, connector, kind):
    time = 1735689600000
    return {
        "id": id_, "createdAt": time, "status": "queued", "attempts": 3, "delivered": {},
        "destinationIds": ["trakt"],
        "state": {"connectorId": connector, "kind": kind, "rawTitle": title, "url": url,
                  "progress": 1, "paused": False, "capturedAt": time},
    }


def portable_download(driver, downloads, button, extension, scope=BACKUP):
    previous = set(downloads.iterdir())
    click(driver, button, scope)
    def downloaded(_):
        paths = [p for p in set(downloads.iterdir()) - previous if p.suffix == "." + extension]
        if len(paths) == 1 and not list(downloads.glob("*.part")) and paths[0].stat().st_size:
            return paths[0]
        return False
    return wait(driver, downloaded).read_text(encoding="utf-8")


def run_portable_media():
    package = load_package("E2_CANDIDATE_FIREFOX")
    canary = "portable-private-fixture"
    comic = "https://www.webtoons.com/en/fantasy/fixture/ep-2/viewer"
    video = "https://www.youtube.com/watch"
    expected = {"chapter-�": comic + "?title_no=12&episode_no=2",
                "ambiguous-chapter": comic, "fixture-video": video + "?v=abcdefghijk"}
    fixture = [
        portable_fixture("chapter-�", "Fixture chapter", comic +
                "?title_no=0012&episode_no=02&token=" + canary + "#private", "webtoons", "manga"),
        portable_fixture("ambiguous-chapter", "Ambiguous chapter", comic +
                "?title_no=12&episode_no=2&episode_no=3", "webtoons", "manga"),
        portable_fixture("fixture-video", "Fixture video", "https://user:" + canary +
                "@www.youtube.com/watch?v=abcdefghijk&t=42", "generic-video", "movie"),
        portable_fixture("chapter-" + chr(0x1FFFF), "Malformed legacy ID", comic,
                "webtoons", "manga"),
    ]
    with tempfile.TemporaryDirectory(prefix="omni-firefox-portable-media-") as folder:
        root = Path(folder)
        file = root / "fixture.json"
        file.write_text(json.dumps({"version": 2, "exportedAt": 1735689601000, "store": {
            "history": fixture, "backends:trakt": {"token": canary},
        }}), encoding="utf-8")
        downloads = root / "downloads"
        with installed(package, root / "source", downloads) as (driver, page):
            driver.get(page + "#preferences")
            verify_file(driver, file)
            text(driver, "3 new; 0 already present.")
            text(driver, "Skipped malformed records: 1")
            assert history(driver) == {}, "Preview must not write History"
            click(driver, "Restore reviewed file", BACKUP)
            text(driver, "Restored 3 entries locally.")
            original = history(driver)
            assert len(original) == 3
            raw_json = portable_download(driver, downloads, "Export as JSON", "json")
            raw_ndjson = portable_download(driver, downloads, "Export as NDJSON", "ndjson")
            raw_csv = portable_download(driver, downloads, "Export history as CSV", "csv")
            direct = json.loads(raw_json)
            ndjson = [json.loads(line) for line in raw_ndjson.splitlines()]
            spreadsheet = list(csv.DictReader(raw_csv.splitlines()))
            assert canary not in raw_json + raw_ndjson + raw_csv
            for records in (direct["occurrences"],
                            [record["value"] for record in ndjson if record["type"] == "occurrence"],
                            spreadsheet):
                assert len(records) == 3 and {r["id"]: r["url"] for r in records} == expected
            assert direct["manifest"]["occurrenceCount"] == ndjson[-1]["manifest"]["occurrenceCount"] == 3
            assert direct["manifest"]["skippedMalformed"] == ndjson[-1]["manifest"]["skippedMalformed"] == 0
            assert history(driver) == original
            assert not driver.execute_async_script("""
              const done=arguments[arguments.length-1];
              browser.storage.local.get(null).then(v=>done(JSON.stringify(v).includes(arguments[0])),
                ()=>done(true));
            """, canary), "A portable file restored private settings or credentials"
            manifest, part, digest = exported(driver, page, downloads, original)
            assert canary.encode() not in part.read_bytes()
            assert {i: v["state"]["url"] for i, v in original.items()} == expected
        with installed(package, root / "target", root / "fresh-downloads") as (driver, page):
            result = restore(driver, page, manifest, part, original, {})
            assert {i: v["state"]["url"] for i, v in result.items()} == expected
    receipt = {**package[2], "schema": 1, "status": "PASS", "scope": "portable-history-media",
        "browserVersion": os.environ["E2_EXPECTED_FIREFOX_VERSION"], "synthetic": True,
        "formats": ["json", "ndjson", "csv", "restorable v2 chain"], "profiles": 2,
        "reviewedAndRestored": 3, "rejectedNonPortableIds": 1, "exportAndRestore": True,
        "exactSafeUrls": True, "exportedPartSha256": digest, "providerWork": False}
    with Path(os.environ["E2_FIREFOX_RELEASE_REPORT"]).open("x") as report:
        json.dump(receipt, report, indent=2)
        report.write("\n")
    print("PASS exact Firefox ZIP: three analytical downloads, privacy-safe identities, native backup and fresh-profile restore", flush=True)


def unchanged_migration_source(driver, source):
    result = driver.execute_async_script("""
      const done=arguments[arguments.length-1];
      (async()=>{
        const keys=['history','queue','settings','backends:trakt'];
        const [storage,grants]=await Promise.all([
          browser.storage.local.get(keys),browser.permissions.getAll()]);
        if(!(await indexedDB.databases()).some(r=>r.name==='omniscrobbler-ledger'))
          return {storage,grants:grants.origins,counts:[0,0,0,0],marker:null};
        const db=await new Promise((yes,no)=>{const r=indexedDB.open('omniscrobbler-ledger');
            r.onsuccess=()=>yes(r.result);r.onerror=()=>no(r.error);});
        try{return await new Promise((yes,no)=>{
          const names=['events','queue','receipts','sessions'];
          const tx=db.transaction([...names,'meta']);
          const counts=names.map(n=>tx.objectStore(n).count());
          const marker=tx.objectStore('meta').get('migrationVersion');
          tx.oncomplete=()=>yes({storage,grants:grants.origins,counts:counts.map(n=>n.result),
                                  marker:marker.result?.value??null});
          tx.onabort=()=>no(tx.error);
        });}finally{db.close();}
      })().then(done,()=>done(null));
    """)
    assert result == {"storage": source, "grants": [], "counts": [0, 0, 0, 0], "marker": None}


def run_legacy_recovery():
    package = load_package("E2_CANDIDATE_FIREFOX")
    known = "legacy-upgrade-credential-canary"
    first = portable_fixture("legacy-film", "Old local film",
            "https://fixture.invalid/title?auth=" + known, "generic-video", "movie")
    first["status"] = "pending"
    second = portable_fixture("legacy-queue", "Older unbound queue occurrence",
            "https://example.invalid/watch", "generic-video", "movie")
    second.pop("destinationIds")
    second["expandDestinations"] = True
    invalid = portable_fixture("nonportable" + chr(0x1ffff), "Unsupported old identifier",
            "https://fixture.invalid/other", "generic-video", "movie")
    invalid["status"] = "pending"
    source = {"history": [first, invalid], "queue": [second],
              "settings": {"fixture": known}, "backends:trakt": {"token": known}}
    label = "Download legacy History recovery file"
    with tempfile.TemporaryDirectory(prefix="omni-firefox-legacy-recovery-") as folder:
        root = Path(folder)
        downloads = root / "downloads"
        with installed(package, root / "upgrade", downloads, legacy=source) as (driver,page):
            text(driver, "Could not load History. Your entries have not been changed.", "//body")
            unchanged_migration_source(driver, source)
            assert not list(downloads.iterdir()), "Upgrade downloaded without asking"
            raw = portable_download(driver, downloads, label, "json", "//body")
            text(driver, "Prepared a local recovery file with 2 History entries.", "//body")
            text(driver, "Skipped malformed records: 1. The original profile was not changed.", "//body")
            unchanged_migration_source(driver, source)
            bundle = json.loads(raw)
            assert bundle["version"] == 2 and bundle["credentialStoresIncluded"] is False
            assert set(bundle["store"]) == {"history"}
            assert known not in raw and "expandDestinations" not in raw and "destinationIds" not in raw
            assert {row["id"] for row in bundle["store"]["history"]} == {"legacy-film","legacy-queue"}
            assert all(row["status"] == "pending" and row["attempts"] == 0
                       for row in bundle["store"]["history"])
            path = next(downloads.glob("*.json"))
        with installed(package, root / "fresh", root / "fresh-downloads") as (driver,page):
            driver.get(page + "#preferences")
            verify_file(driver,path)
            text(driver, "2 new; 0 already present.")
            assert history(driver) == {}
            click(driver, "Restore reviewed file", BACKUP)
            text(driver, "Restored 2 entries locally.")
            driver.refresh()
            records = wait(driver, history)
            assert set(records) == {"legacy-film","legacy-queue"}
            assert all(r["status"] == "pending" and not r.get("destinationIds") for r in records.values())
    receipt = {**package[2], "schema": 1, "status": "PASS", "scope": "legacy-migration-recovery",
        "browserVersion": os.environ["E2_EXPECTED_FIREFOX_VERSION"], "syntheticPredecessor": True, "coldRestart": True,
        "originalLegacySourceUnchanged": True, "migrationStillFailClosed": True,
        "nativeDownload": True, "localEntriesRestored": 2, "skippedMalformed": 1,
        "credentialsQueuesReceiptsRestored": False, "hostGrants": 0}
    with Path(os.environ["E2_FIREFOX_RELEASE_REPORT"]).open("x") as report:
        json.dump(receipt, report, indent=2)
        report.write(chr(10))
    print("PASS exact Firefox ZIP: blocked synthetic upgrade kept source; safe local recovery restored in a separate profile")


def run_account_recovery():
    package = load_package("E2_CANDIDATE_FIREFOX")
    stalled = portable_fixture("legacy-unreviewed", "Old unreadable queue fixture",
                              "https://media.invalid/watch", "generic-video", "movie")
    stalled.pop("destinationIds")
    stalled["expandDestinations"] = True
    untouched = {"history": [], "queue": [stalled], "settings": {"fixture": "account-recovery"},
                 "backends:trakt": {"token": "disconnected-fixture"}}
    keys = ["backends:webhook", "backends:simkl", "simkl:authorization-attempt"]
    source = {**untouched, keys[0]: {"url": "https://webhook-recovery.invalid/"},
              keys[1]: {"accessToken": "expired-synthetic", "expiresAt": 1},
              keys[2]: "pending-synthetic"}
    with tempfile.TemporaryDirectory(prefix="omni-firefox-account-recovery-") as folder:
        root = Path(folder)
        with installed(package, root/"profile", root/"downloads", legacy=source) as (driver,page):
            text(driver, "Could not load History. Your entries have not been changed.", "//body")
            unchanged_migration_source(driver, untouched)
            driver.get(page + "#accounts")
            accounts = "//section[h2[normalize-space()='Accounts']]"

            def credential_presence():
                return driver.execute_async_script("""
                    const keys=arguments[0], done=arguments[arguments.length-1];
                    browser.storage.local.get(keys).then(s=>done(keys.map(key=>Object.hasOwn(s,key))));
                """, keys)

            visible = wait(driver, lambda d: next((phrase for phrase in [
                "Delivery history is unavailable.", "Unable to load accounts."
            ] if phrase in d.find_element(By.XPATH, accounts).text), False))
            assert visible == "Delivery history is unavailable.", (
                "Ledger failure hid the local account recovery controls", visible)
            assert credential_presence() == [True, True, True]
            unavailable = driver.find_element(By.XPATH, accounts).text
            assert "no deliveries yet" not in unavailable
            for action in ("Connect", "Edit", "Allow data transmission", "Publish now playing"):
                assert not driver.find_elements(By.XPATH, accounts+"//*[normalize-space()="+json.dumps(action)+
                                                " and (self::button or self::label)]"), action
            for title, present in (("Webhook", [False, True, True]), ("Simkl", [False, False, False])):
                row = accounts + "//li[.//span[normalize-space()="+json.dumps(title)+"]]"
                click(driver, "Remove local credentials", row)
                wait(driver, lambda _: credential_presence() == present)
                assert not driver.find_elements(By.XPATH, row+"//button[normalize-space()='Connect']")
            driver.refresh()
            text(driver, "Delivery history is unavailable.", accounts)
            assert credential_presence() == [False, False, False]
            unchanged_migration_source(driver, untouched)
            driver.find_element(By.XPATH, accounts+"//a[normalize-space()='Open History recovery']").click()
            text(driver, "Could not load History. Your entries have not been changed.", "//body")
            unchanged_migration_source(driver, untouched)
        with installed(package, root/"healthy", root/"healthy-downloads") as (driver,page):
            driver.get(page + "#accounts")
            text(driver, "no deliveries yet", accounts)
            wait(driver, lambda d: any(b.is_enabled() for b in d.find_elements(
                By.XPATH, accounts+"//button[normalize-space()='Connect']")))
            assert "Delivery history is unavailable." not in driver.find_element(By.XPATH, accounts).text
    result = {**package[2], "scope": "installed-account-recovery-with-blocked-history",
              "browserVersion": os.environ["E2_EXPECTED_FIREFOX_VERSION"], "coldSyntheticUpgrade": True,
              "status": "PASS", "restoredQueue": False, "providerWork": False, "hostGrants": 0,
              "healthyConnectControlAvailable": True}
    with Path(os.environ["E2_FIREFOX_RELEASE_REPORT"]).open("x") as report:
        json.dump(result, report, indent=2)
        report.write("\n")
    print(f"PASS installed Firefox {os.environ['E2_EXPECTED_FIREFOX_VERSION']} account-recovery: "
          "local Webhook and expired Simkl credentials removed with History still blocked; "
          "original queue and other data unchanged; no provider work", flush=True)


def run_continue_after_upgrade():
    package = load_package("E2_CANDIDATE_FIREFOX")
    video = "https://www.youtube.com/watch?v=a1b2c3d4e5f"

    def observation(id_, title, url, offset, connector="generic-video", unfinished=True):
        row = portable_fixture(id_, title, url, connector, "movie")
        row.pop("destinationIds")
        row["status"] = "pending"
        row["attempts"] = 0
        row["createdAt"] += offset
        row["state"].update(capturedAt=row["createdAt"], progress=0.25 if unfinished else 1,
                            position=83)
        if unfinished:
            row["startedOnly"] = True
        return row

    existing = [observation("video-resume", "Resume video fixture", video, 1, "youtube"),
        observation("article-resume", "Resume other fixture", "https://media.invalid/resume", 2),
        observation("superseded", "Superseded start fixture",
                    "https://www.youtube.com/watch?v=z1b2c3d4e5f", 3, "youtube"),
        observation("completed", "Completed fixture",
                    "https://www.youtube.com/watch?v=z1b2c3d4e5f", 4, "youtube", unfinished=False)]
    existing += [observation("local-"+str(i), "Unavailable fixture "+str(i),
                "blob:https://media.invalid/"+str(i), 100+i) for i in range(12)]
    existing += [observation("with-userinfo", "Protected address fixture",
                             "https://synthetic:private@media.invalid/episode", 112)]
    with tempfile.TemporaryDirectory(prefix="omni-firefox-continue-after-upgrade-") as folder:
        root = Path(folder)
        with installed(package, root/"profile", root/"downloads", legacy={"history": existing}) as (driver,page):
            before = wait(driver, lambda d: (rows if len(rows := history(d) or {}) == len(existing) else False))
            text(driver, "17 on page · 17 total", "//body")
            detail = wait(driver, lambda d: d.find_element(By.CSS_SELECTOR, "details.continue"))
            detail.find_element(By.TAG_NAME, "summary").click()
            links = {a.find_element(By.TAG_NAME, "strong").text: a.get_dom_attribute("href")
                     for a in detail.find_elements(By.CSS_SELECTOR, "a.continue-item")}
            assert links == {"Resume video fixture": video+"&t=83",
                             "Resume other fixture": "https://media.invalid/resume"}, (
                  "Unopenable or superseded History entries consumed the Continue slots", list(links))
            assert detail.find_element(By.TAG_NAME, "summary").text.endswith("(2)")
            assert history(driver) == before
            assert before["with-userinfo"]["state"]["url"] == "https://synthetic:private@media.invalid/episode"
            assert driver.execute_async_script("""
                const done=arguments[arguments.length-1];
                Promise.all([browser.permissions.getAll(),browser.storage.local.get('history')])
                  .then(([p,s])=>done([p.origins,s.history===undefined]),()=>done(null));
            """) == [[], True]
    receipt = {**package[2], "browserVersion": os.environ["E2_EXPECTED_FIREFOX_VERSION"],
               "scope": "installed-continue-after-legacy-upgrade", "status": "PASS",
               "historyRecords": len(existing), "resumeLinks": 2, "synthetic": True,
               "providerWork": False, "hostGrants": 0}
    with Path(os.environ["E2_FIREFOX_RELEASE_REPORT"]).open("x") as report:
        json.dump(receipt, report, indent=2)
        report.write("\n")
    print(f"PASS installed Firefox {os.environ['E2_EXPECTED_FIREFOX_VERSION']} continue-after-upgrade: "
          "two safe resume links and a saved timestamp; unsafe/no-link or completed items retained only in History",
          flush=True)


if __name__ == "__main__":
    if os.environ.get("E2_CONTINUE_UPGRADE_ONLY") == "1":
        run_continue_after_upgrade()
    elif os.environ.get("E2_ACCOUNT_RECOVERY_ONLY") == "1":
        run_account_recovery()
    elif os.environ.get("E2_LEGACY_RECOVERY_ONLY") == "1":
        run_legacy_recovery()
    elif os.environ.get("E2_PORTABLE_MEDIA_ONLY") == "1":
        run_portable_media()
    else:
        run()
