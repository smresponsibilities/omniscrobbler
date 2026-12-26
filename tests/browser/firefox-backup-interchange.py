"""Export in one exact Firefox package; review and restore in a separate profile."""
import hashlib
import json
import os
import re
import tempfile
from contextlib import contextmanager
from pathlib import Path

from selenium import webdriver
from selenium.common.exceptions import TimeoutException
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service
from selenium.webdriver.support.ui import WebDriverWait

from firefox_package_proof import ADDON_ID, verify_archive, verify_served_package

BACKUP = "//section[h2[normalize-space()='Backup']]"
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


@contextmanager
def installed(package, profile, downloads):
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
    opts.set_preference("browser.download.folderList", 2)
    opts.set_preference("browser.download.dir", str(downloads))
    opts.set_preference("browser.download.useDownloadDir", True)
    opts.set_preference("browser.helperApps.neverAsk.saveToDisk", "application/json")
    opts.set_preference("browser.download.alwaysOpenPanel", False)
    opts.set_preference("browser.download.always_ask_before_handling_new_types", False)
    service = Service(executable_path=os.environ["GECKODRIVER"], service_args=["--allow-system-access"])
    with webdriver.Firefox(options=opts, service=service) as driver:
        assert Path(driver.capabilities["moz:profile"]).resolve() == profile.resolve()
        assert driver.capabilities["browserVersion"] == os.environ["E2_EXPECTED_FIREFOX_VERSION"]
        driver.set_script_timeout(8)
        assert driver.install_addon(str(archive), temporary=True) == ADDON_ID
        driver.set_context("chrome")
        try:
            page = driver.execute_script("""
              const {ExtensionParent}=ChromeUtils.importESModule('resource://gre/modules/ExtensionParent.sys.mjs');
              const extension=ExtensionParent.GlobalManager.getExtension(arguments[0]);
              return new URL('options.html',extension.baseURI.spec).href;
            """, ADDON_ID)
        finally:
            driver.set_context("content")
        driver.get(page + "#history")
        verify_served_package(driver, stamp["files"])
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


if __name__ == "__main__":
    run()
