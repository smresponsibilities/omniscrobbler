"""Real Firefox temporary add-on smoke and local capture (no provider network)."""
import hashlib
import json
import os
import tempfile
from urllib.parse import urlsplit
from urllib.request import Request, urlopen
from pathlib import Path
from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service
from selenium.webdriver.support import expected_conditions as EC
from selenium.webdriver.support.ui import Select, WebDriverWait
from firefox_bidi import MainRealm

ADDON = "omniscrobbler@shivammahajan.com"
UUID = "7ecfca80-529c-41f9-a21e-305a1718f052"
ORIGIN = "http://127.0.0.1:18765"
PATTERN = "http://127.0.0.1/*"
journey = os.environ.get("E2_FIREFOX_JOURNEY", "all")
if journey not in ("all", "foreground-capture", "library-delete", "multipart-restore"):
    raise SystemExit(f"Unknown Firefox journey: {journey}")
download_dir = tempfile.TemporaryDirectory(prefix='cs101-firefox-')
options = Options()
options.add_argument("-headless")
options.set_capability("webSocketUrl", True)
# Keep real browser prompts open for explicit assertion and resolution.
options.set_capability("unhandledPromptBehavior", "ignore")
options.set_preference("extensions.webextensions.uuids", json.dumps({ADDON: UUID}))
options.set_preference("network.proxy.type", 1)
options.set_preference("network.proxy.http", "127.0.0.1")
options.set_preference("network.proxy.http_port", 1)
options.set_preference("network.proxy.ssl", "127.0.0.1")
options.set_preference("network.proxy.ssl_port", 1)
options.set_preference("network.proxy.no_proxies_on", "127.0.0.1, localhost")
options.set_preference("media.autoplay.default", 0)
options.set_preference("browser.download.folderList", 2)
options.set_preference("browser.download.dir", download_dir.name)
options.set_preference("browser.download.useDownloadDir", True)
options.set_preference("browser.helperApps.neverAsk.saveToDisk", "application/json,application/octet-stream,text/csv")
options.set_preference("browser.download.alwaysOpenPanel", False)
options.set_preference("browser.download.always_ask_before_handling_new_types", False)
if os.environ.get("FIREFOX_BINARY"):
    options.binary_location = os.environ["FIREFOX_BINARY"]
service = Service(service_args=["--allow-system-access"], log_output="geckodriver-e2.log")
driver = webdriver.Firefox(options=options, service=service)
driver.set_script_timeout(25)
wait = WebDriverWait(driver, 35)
base = f"moz-extension://{UUID}"
def script(source, *args):
    result = driver.execute_async_script(
        "const done=arguments[arguments.length-1];"
        "Promise.resolve().then(async()=>{" + source + "}).then(value=>done({value}),error=>done({error:String(error)}));",
        *args,
    )
    if "error" in result:
        raise AssertionError(result["error"])
    return result.get("value")

SNAPSHOT = """
      const db=await new Promise((resolve,reject)=>{const req=indexedDB.open('omniscrobbler-ledger');req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});
      try{return await new Promise((resolve,reject)=>{
        const tx=db.transaction(['events','sessions','meta','queue']);
        const reads=Object.fromEntries(['events','sessions','meta','queue'].map(name=>[name,tx.objectStore(name).getAll()]));
        tx.oncomplete=()=>resolve(Object.fromEntries(Object.entries(reads).map(([name,req])=>[name,req.result])));
        tx.onabort=()=>reject(tx.error);
      });}finally{db.close();}
"""


def snapshot(realm=None):
    if realm is None:
        return script(SNAPSHOT)
    # Inspect the owning extension tab without selecting it and invalidating the
    # real browser attention used to admit the muted media fixture.
    return json.loads(realm.evaluate("(async()=>{" + SNAPSHOT + "})().then(value=>JSON.stringify(value))"))


def multipart_restore_journey():
    archive_seed = Path("tests/browser/cs104-archive.js").read_text().strip().removesuffix(";")
    def archive_call(mode):
        return script("return await (" + archive_seed + ")(arguments[0]);", mode)
    archive_count = 1150
    baseline = {row["id"]: row for row in snapshot()["events"]}
    assert baseline, "Restore verification must preserve pre-existing History"
    assert archive_call("count") == 0
    archive_call("seed")
    assert archive_call("count") == archive_count
    try:
        driver.find_element(By.XPATH, "//button[normalize-space()='Export restorable backup']").click()
        def save_part(name):
            button = driver.find_element(By.XPATH, "//button[normalize-space()='" + name + "']")
            filename = button.get_attribute("title") if name == "Download manifest" else name
            assert filename.endswith(".json")
            button.click()
            path = Path(download_dir.name) / filename
            WebDriverWait(driver, 180).until(lambda d: path.exists() and not list(Path(download_dir.name).glob("*.part")))
            return path
        WebDriverWait(driver, 180).until(lambda d: d.find_element(By.XPATH, "//button[normalize-space()='Download manifest']"))
        manifest_path = save_part("Download manifest")
        manifest = json.loads(manifest_path.read_text())
        assert manifest["format"] == "portable-backup-v2-chain"
        assert len(manifest["parts"]) > 1
        assert sum(part["bytes"] for part in manifest["parts"]) > 8 * 1024 * 1024
        part_paths = []
        exported_ids = []
        for part in manifest["parts"]:
            path = save_part(part["filename"])
            content = path.read_bytes()
            assert len(content) == part["bytes"] and hashlib.sha256(content).hexdigest() == part["sha256"]
            rows = json.loads(content)["store"]["history"]
            assert len(rows) == part["occurrenceCount"]
            exported_ids.extend(row["id"] for row in rows)
            part_paths.append(path)
        assert len(exported_ids) == len(set(exported_ids)) == manifest["occurrenceCount"]
        archive_ids = {key for key in exported_ids if key.startswith("cs104-archive:")}
        existing_ids = set(exported_ids) - archive_ids
        assert len(archive_ids) == archive_count
        assert existing_ids and existing_ids <= baseline.keys()
        existing = len(existing_ids)
        archive_call("cleanup")
        assert archive_call("count") == 0
        manifest_selector = "//label[contains(.,'Multipart manifest')]//input"
        parts_selector = "//label[contains(.,'All numbered backup parts')]//input"
        verify_selector = "//button[normalize-space()='Verify backup and preview']"
        restore_selector = "//button[normalize-space()='Restore verified backup']"
        driver.find_element(By.XPATH, manifest_selector).send_keys(str(manifest_path))
        driver.find_element(By.XPATH, parts_selector).send_keys(str(part_paths[0]))
        driver.find_element(By.XPATH, verify_selector).click()
        wait.until(lambda d: "Missing or extra archive parts" in d.find_element(By.TAG_NAME, "body").text)
        assert archive_call("count") == 0
        driver.refresh()
        wait.until(lambda d: d.find_element(By.XPATH, manifest_selector)).send_keys(str(manifest_path))
        driver.find_element(By.XPATH, parts_selector).send_keys("\n".join(str(path) for path in reversed(part_paths)))
        driver.find_element(By.XPATH, verify_selector).click()
        def archive_message(prefix):
            def read(d):
                card = d.find_element(By.XPATH, "//section[h2[normalize-space()='Backup']]")
                errors = card.find_elements(By.CSS_SELECTOR, "[role='alert']")
                assert not any(e.is_displayed() for e in errors), [e.text for e in errors]
                return next(
                    (" ".join(e.text.split()) for e in card.find_elements(By.CSS_SELECTOR, "[role='status']")
                     if e.text.startswith(prefix)),
                    False,
                )
            return WebDriverWait(driver, 180).until(read, f"No visible backup message starting with {prefix!r}")
        assert archive_message("Verified ") == (
            f"Verified {len(part_paths)} backup parts. {archive_count} new entries; "
            f"{existing} already present. Nothing has been restored."
        )
        assert archive_call("count") == 0
        persisted_before = snapshot()
        assert {row["id"]: row for row in persisted_before["events"]} == baseline
        driver.find_element(By.XPATH, restore_selector).click()
        assert archive_message("Restored ") == (
            f"Restored {archive_count} entries; {existing} already present. No delivery was queued."
        )
        assert archive_call("count") == archive_count
        driver.refresh()
        wait.until(lambda d: d.find_element(By.XPATH, manifest_selector))
        persisted = snapshot()
        by_id = {row["id"]: row for row in persisted["events"]}
        assert set(by_id) == set(baseline) | archive_ids
        assert {key: by_id[key] for key in baseline} == baseline
        assert not any(row["eventId"] in archive_ids for row in persisted["queue"])
        print(json.dumps({
            "browser": driver.capabilities["browserVersion"], "scope": "disposable-loopback",
            "multipartRestore": "PASS", "parts": len(part_paths), "added": archive_count,
            "duplicates": existing, "preserved": len(baseline), "archiveQueue": 0,
        }), flush=True)
    finally:
        archive_call("cleanup")


def encrypted_sync_journey():
    seed = Path("tests/browser/cs107-state.js").read_text().strip().removesuffix(";")
    devices = []
    def invoke(device, source, *args):
        result = device.execute_async_script(
            "const done=arguments[arguments.length-1];"
            "Promise.resolve().then(async()=>{" + source + "}).then(value=>done({value}),error=>done({error:String(error)}));",
            *args,
        )
        assert "error" not in result, result
        return result.get("value")
    def state(device, name=None):
        return invoke(device, "return await (" + seed + ")(arguments[0], arguments[1]);", name, ORIGIN)
    def sync(device, password, initialize, success):
        for label, value in [
            ("HTTPS object URL", ORIGIN + "/cs107/object"),
            ("Authorization (Bearer required for Gist)", "Bearer fixture-sync-token"),
            ("Passphrase", password),
        ]:
            field = device.find_element(By.XPATH, "//label[normalize-space()='" + label + "']//input")
            field.clear()
            field.send_keys(value)
        checkbox = device.find_element(By.XPATH, "//label[contains(normalize-space(.),'Create object only if missing')]//input")
        if checkbox.is_selected() != initialize:
            checkbox.click()
        device.find_element(By.XPATH, "//button[normalize-space()='Synchronize encrypted history']").click()
        message = "Encrypted history synchronized" if success else "Sync did not complete"
        status = WebDriverWait(device, 60).until(
            lambda d: next(
                (element.text for element in d.find_elements(By.CSS_SELECTOR, "[role='status'], [role='alert']")
                 if "Encrypted history synchronized" in element.text or "Sync did not complete" in element.text),
                False,
            )
        )
        assert message in status, status
    def writes():
        with urlopen(ORIGIN + "/evidence", timeout=5) as response:
            return sum(row.get("type") == "cs107-write" for row in json.load(response))
    try:
        for name in ["a", "b"]:
            device = webdriver.Firefox(options=options, service=Service(
                service_args=["--allow-system-access"], log_output="geckodriver-cs107-" + name + ".log"))
            devices.append(device)
            device.set_script_timeout(30)
            assert device.install_addon(str(Path(".output/firefox-mv3").resolve()), temporary=True) == ADDON
            device.get(base + "/options.html#history")
            WebDriverWait(device, 35).until(lambda d: "No scrobbles yet." in d.find_element(By.TAG_NAME, "body").text)
            WebDriverWait(device, 35).until(lambda d: invoke(d, """
              const db=await new Promise((resolve,reject)=>{const req=indexedDB.open('omniscrobbler-ledger');req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});
              try{return await new Promise((resolve,reject)=>{const req=db.transaction('meta').objectStore('meta').get('migrationVersion');req.onsuccess=()=>resolve(req.result?.value===1);req.onerror=()=>reject(req.error);});}finally{db.close();}
            """))
            device.set_context("chrome")
            try:
                result = device.execute_async_script("""
                  const done=arguments[arguments.length-1];
                  (async()=>{
                    const {ExtensionPermissions}=ChromeUtils.importESModule('resource://gre/modules/ExtensionPermissions.sys.mjs');
                    const {ExtensionParent}=ChromeUtils.importESModule('resource://gre/modules/ExtensionParent.sys.mjs');
                    const extension=ExtensionParent.GlobalManager.getExtension(arguments[0]);
                    if(!extension)throw Error('temporary addon not running');
                    // Fixture transport test only; the exact package runs Firefox's owned prompts.
                    await ExtensionPermissions.add(arguments[0],{permissions:[],origins:[arguments[1]],
                      data_collection:['authenticationInfo','browsingActivity','websiteActivity','websiteContent']},extension);
                  })().then(()=>done({ok:true}),error=>done({error:String(error)}));
                """, ADDON, PATTERN)
                assert result.get("ok"), result
            finally:
                device.set_context("content")
            assert invoke(device, "return await browser.permissions.contains({origins:[arguments[0]]});", PATTERN)
            device.get(base + "/options.html#preferences")
            WebDriverWait(device, 35).until(lambda d: d.find_element(By.XPATH, "//summary[normalize-space()='Encrypted history sync']")).click()
            WebDriverWait(device, 35).until(lambda d: d.find_element(By.XPATH, "//button[normalize-space()='Synchronize encrypted history']"))
            assert state(device, name)
        a, b = devices
        password = "fixture passphrase 107"
        sync(a, password, True, True)
        sync(b, password, False, True)
        sync(a, password, False, True)
        for device in devices:
            row = state(device)
            assert row["records"] == ["cs107-device-a", "cs107-device-b"], row
            assert row["pins"] == row["records"], row
            assert len(row["audits"]) == 2 and len(row["authority"]) == 1, row
            assert row["queue"] == row["receipts"] == 0, row
        before = state(b)
        assert writes() == 3
        sync(b, "wrong fixture passphrase", False, False)
        assert state(b) == before and writes() == 3
        with urlopen(Request(ORIGIN + "/cs107/tamper", method="POST"), timeout=5) as response:
            assert response.status == 200
        sync(b, password, False, False)
        assert state(b) == before and writes() == 3
        print("PASS CS-107 FIREFOX encrypted two-profile convergence and tamper rejection", flush=True)
    finally:
        for device in devices:
            device.quit()

try:
    print("FIREFOX", driver.capabilities.get("browserVersion"), flush=True)
    addon = driver.install_addon(str(Path(".output/firefox-mv3").resolve()), temporary=True)
    assert addon == ADDON, addon
    driver.set_context("chrome")
    try:
        base = wait.until(lambda d: d.execute_script("""
          const policy = WebExtensionPolicy.getByID(arguments[0]);
          return policy?.active ? policy.getURL('') : null;
        """, ADDON)).rstrip("/")
    finally:
        driver.set_context("content")
    target = urlsplit(base)
    assert target.scheme == "moz-extension" and target.netloc and not target.path
    driver.get(base + "/options.html#history")
    assert driver.execute_script("return browser.runtime.id") == ADDON
    wait.until(lambda d: "No scrobbles yet." in d.find_element(By.TAG_NAME, "body").text)
    # The empty-history placeholder can render before onMount finishes. Do not
    # create a database from the test before the application initializes it.
    wait.until(lambda d: script("return (await indexedDB.databases()).some(db=>db.name==='omniscrobbler-ledger');"))
    wait.until(lambda d: any(row["key"] == "migrationVersion" and row["value"] == 1 for row in snapshot()["meta"]))
    assert script("return await browser.runtime.sendMessage({type:'sync-now'});") is None
    print("PASS FIREFOX temporary install, real options boot, background message and authoritative IDB", flush=True)
    driver.get(base + "/options.html#sites")
    onboarding = wait.until(EC.visibility_of_element_located((By.CSS_SELECTOR, ".empty ol li:last-child")))
    layout = driver.execute_script("""
      const item = arguments[0];
      const link = item.querySelector('a');
      return [getComputedStyle(item).display, getComputedStyle(link).display, link.hash];
    """, onboarding)
    assert layout == ["list-item", "inline", "#history"], layout

    # Privileged disposable-profile setup, not native dialog automation. The actual grant
    # is checked via the public extension API before the app's real Add site UI is used.
    driver.set_context("chrome")
    try:
        result = driver.execute_async_script("""
          const done=arguments[arguments.length-1];
          (async()=>{
            const {ExtensionPermissions}=ChromeUtils.importESModule('resource://gre/modules/ExtensionPermissions.sys.mjs');
            const {ExtensionParent}=ChromeUtils.importESModule('resource://gre/modules/ExtensionParent.sys.mjs');
            const extension=ExtensionParent.GlobalManager.getExtension(arguments[0]);
            if(!extension)throw Error('temporary addon not running');
            await ExtensionPermissions.add(arguments[0],{permissions:[],origins:[arguments[1]],data_collection:[]},extension);
          })().then(()=>done({ok:true}),error=>done({error:String(error)}));
        """, ADDON, PATTERN)
        assert result.get("ok"), result
    finally:
        driver.set_context("content")
    assert script("return await browser.permissions.contains({origins:['http://127.0.0.1/*']});")
    script("await browser.storage.local.set({settings:{thresholds:{minDurationSeconds:5,videoThreshold:0.5}}});")
    driver.get(base + "/options.html#sites")
    wait.until(lambda d: d.find_element(By.XPATH, "//button[normalize-space()='All']"))
    assert len(driver.find_elements(By.CSS_SELECTOR, ".site-list li")) == 0
    driver.find_element(By.XPATH, "//button[normalize-space()='Manga & Manhwa']").click()
    wait.until(lambda d: len(d.find_elements(By.CSS_SELECTOR, ".site-list li")) == 12)
    driver.find_element(By.XPATH, "//button[normalize-space()='All']").click()
    wait.until(lambda d: len(d.find_elements(By.CSS_SELECTOR, ".site-list li")) == 0)
    driver.find_element(By.XPATH, "//button[normalize-space()='Books & Web Novels']").click()
    search = driver.find_element(By.CSS_SELECTOR, "input[aria-label='Filter preloaded sites']")
    search.send_keys("MangaDex")
    wait.until(lambda d: len(d.find_elements(By.CSS_SELECTOR, ".site-list li")) == 1)
    assert "MangaDex" in driver.find_element(By.CSS_SELECTOR, ".site-list li").text
    search.send_keys("\ue009", "a", "\ue003")
    driver.find_element(By.XPATH, "//button[normalize-space()='All']").click()
    wait.until(lambda d: len(d.find_elements(By.CSS_SELECTOR, ".site-list li")) == 0)
    screen_dir = Path(os.environ.get("RUNNER_TEMP", tempfile.gettempdir())) / "e4-screens-firefox"
    screen_dir.mkdir(parents=True, exist_ok=True)
    driver.save_screenshot(str(screen_dir / "sites-all.png"))
    seen = set()
    for category, count in [("Video Platforms", 28), ("Movies & TV", 61), ("Anime", 15), ("Manga & Manhwa", 21), ("Webtoons", 17), ("Books & Web Novels", 41)]:
        driver.find_element(By.XPATH, f"//button[normalize-space()='{category}']").click()
        wait.until(lambda d: len(d.find_elements(By.CSS_SELECTOR, ".site-list li")) == min(12, count))
        driver.save_screenshot(str(screen_dir / (category.replace(" ", "-") + ".png")))
        while len(driver.find_elements(By.CSS_SELECTOR, ".site-list li")) < count:
            previous = len(driver.find_elements(By.CSS_SELECTOR, ".site-list li"))
            driver.find_element(By.XPATH, "//button[starts-with(normalize-space(), 'Show more')]").click()
            wait.until(lambda d: len(d.find_elements(By.CSS_SELECTOR, ".site-list li")) > previous)
        rows = driver.find_elements(By.CSS_SELECTOR, ".site-list .name")
        assert len(rows) == count
        for row in rows:
            assert row.text and row.text not in seen
            seen.add(row.text)
    assert len(seen) == 183
    print("PASS FIREFOX all 183 catalog rows render", flush=True)
    for tab, heading in [("history", "History"), ("stats", "Activity"), ("library", "Library"), ("accounts", "Accounts"), ("preferences", "Cleanup rules")]:
        driver.get(base + "/options.html#" + tab)
        wait.until(lambda d: d.find_element(By.XPATH, f"//h2[normalize-space()='{heading}']"))
        driver.save_full_page_screenshot(str(screen_dir / (tab + ".png")))
        if tab == "preferences":
            driver.find_element(By.XPATH, "//summary[normalize-space()='AI tie-breaker']").click()
            driver.save_full_page_screenshot(str(screen_dir / "preferences-expanded.png"))
    driver.get(base + "/popup.html")
    wait.until(lambda d: "Playing" in d.find_element(By.TAG_NAME, "body").text)
    driver.save_screenshot(str(screen_dir / "popup.png"))
    driver.get(base + "/options.html#sites")
    wait.until(lambda d: next((element for element in d.find_elements(
        By.CSS_SELECTOR, "#custom-site-address")
        if element.is_displayed() and element.is_enabled()), False)).send_keys(PATTERN)
    driver.find_element(By.XPATH, "//button[normalize-space()='Add site']").click()
    wait.until(lambda d: script("return (await browser.scripting.getRegisteredContentScripts()).some(row=>row.id==='http://127.0.0.1/*');"))
    history = driver.current_window_handle
    history_realm = MainRealm(driver, route="/options.html#sites")
    driver.switch_to.new_window("tab")
    media = driver.current_window_handle
    driver.get(ORIGIN + "/deliver")
    driver.find_element(By.ID, "play").click()
    try:
        assert driver.execute_script("return document.visibilityState") == "visible"
        def started_fixture(_):
            state = snapshot(history_realm)
            row = next((row for row in state["events"]
                        if row["state"]["rawTitle"] == "Fixture Delivery Film"
                        and row.get("startedOnly") is True), None)
            if row is not None:
                assert not any(job["eventId"] == row["id"] for job in state["queue"])
            return row
        started = wait.until(started_fixture)
        wait.until(lambda d: d.execute_script("return document.querySelector('video').currentTime >= 14"))
        durability = wait.until(lambda _: next(
            (row for row in snapshot(history_realm)["events"]
             if row["id"] == started["id"] and row.get("startedOnly") is False), False))
        assert durability["status"] == "pending"
        assert driver.current_window_handle == media
        assert driver.execute_script("return document.visibilityState") == "visible"
    finally:
        history_realm.close()
    driver.switch_to.window(history)
    driver.get(base + "/options.html#history")
    wait.until(lambda d: "Fixture Delivery Film" in d.find_element(By.TAG_NAME, "body").text)
    state = snapshot()
    rows = [row for row in state["events"] if row["state"]["rawTitle"] == "Fixture Delivery Film"]
    assert len(rows) == 1 and rows[0]["status"] == "pending", rows
    wait.until(lambda d: any(row["id"] == started["id"] and row.get("startedOnly") is False for row in snapshot()["events"]))
    assert len([row for row in snapshot()["events"] if row["state"]["rawTitle"] == "Fixture Delivery Film"]) == 1
    assert any(session.get("occurrenceId") == rows[0]["id"] and session.get("watchedSeconds", 0) > 0 for session in state["sessions"])
    driver.refresh()
    wait.until(lambda d: "Fixture Delivery Film" in d.find_element(By.TAG_NAME, "body").text)
    assert len([row for row in snapshot()["events"] if row["id"] == rows[0]["id"]]) == 1
    print("PASS FIREFOX actual local media capture, durable checkpoint, History render/reload", flush=True)
    if journey == "foreground-capture":
        with urlopen(ORIGIN + "/evidence", timeout=5) as response:
            assert json.load(response) == [], "production capture must stay offline without a connected destination"
        assert not snapshot()["queue"]
        print(json.dumps({
            "browser": driver.capabilities["browserVersion"], "scope": "disposable-loopback",
            "foregroundCapture": "PASS", "rows": 1, "queued": 0, "fixtureRequests": 0,
        }), flush=True)
        raise SystemExit(0)
    driver.get(base + "/options.html#library")
    wait.until(lambda d: d.find_element(By.XPATH, "//button[contains(., 'Fixture Delivery Film')]")).click()
    driver.find_element(By.XPATH, "//label[normalize-space()='Favourite']/input").click()
    driver.find_element(By.CSS_SELECTOR, "input[type='number']").send_keys("8")
    driver.find_element(By.CSS_SELECTOR, "textarea").send_keys("Local fixture note")
    driver.find_element(By.XPATH, "//button[normalize-space()='Save personal details']").click()
    wait.until(lambda d: "Saved on this device." in d.find_element(By.TAG_NAME, "body").text)
    driver.refresh()
    wait.until(lambda d: d.find_element(By.XPATH, "//button[contains(., 'Fixture Delivery Film')]")).click()
    assert driver.find_element(By.CSS_SELECTOR, "textarea").get_attribute("value") == "Local fixture note"
    assert driver.find_element(By.CSS_SELECTOR, "input[type='number']").get_attribute("value") == "8"
    driver.save_full_page_screenshot(str(screen_dir / "library-detail.png"))
    delete_details = (By.XPATH, "//button[normalize-space()='Delete personal details']")
    private_note = (By.CSS_SELECTOR, "textarea")
    for selected in ("dismiss", "accept"):
        wait.until(EC.element_to_be_clickable(delete_details)).click()
        alert = wait.until(EC.alert_is_present(), "Expected Firefox's native Library confirmation")
        assert alert.text == "Delete the private details for this title?"
        if selected == "dismiss":
            alert.dismiss()
            assert driver.find_element(*private_note).get_property("value") == "Local fixture note"
            assert driver.find_element(By.CSS_SELECTOR, "input[type='number']").get_property("value") == "8"
        else:
            alert.accept()
            wait.until(EC.invisibility_of_element_located(delete_details))
    driver.refresh()
    wait.until(EC.element_to_be_clickable((By.XPATH, "//button[contains(., 'Fixture Delivery Film')]"))).click()
    assert driver.find_element(*private_note).get_property("value") == ""
    assert driver.find_element(By.CSS_SELECTOR, "input[type='number']").get_property("value") == ""
    assert [row["id"] for row in snapshot()["events"]] == [started["id"]]
    assert not snapshot()["queue"]
    print("PASS FIREFOX native Library confirmation: cancel preserved details; accept cleared only private details after reload", flush=True)
    if journey == "library-delete":
        with urlopen(ORIGIN + "/evidence", timeout=5) as response:
            assert json.load(response) == []
        print(json.dumps({
            "browser": driver.capabilities["browserVersion"], "scope": "disposable-loopback",
            "libraryDelete": "PASS", "nativeCancel": True, "nativeAccept": True,
            "retainedHistory": 1, "queued": 0, "fixtureRequests": 0,
        }), flush=True)
        raise SystemExit(0)
    if journey == "multipart-restore":
        driver.get(base + "/options.html#preferences")
        driver.set_script_timeout(120)
        multipart_restore_journey()
        with urlopen(ORIGIN + "/evidence", timeout=5) as response:
            assert json.load(response) == []
        raise SystemExit(0)
    print("E2 FIREFOX SUMMARY 2/2; native prompt and provider-consent delivery not certified", flush=True)
    # CS-102: real local capture diagnostics and receipt actions. Firefox has no
    # provider consent in this fixture, so retry must fail closed without I/O.
    driver.get(base + "/options.html#accounts")
    tab_id = script("return (await browser.tabs.query({})).find(row=>row.url===arguments[0])?.id;", ORIGIN + "/deliver")
    assert isinstance(tab_id, int)
    # A synthetic marker, not a real provider credential. The local control proves
    # that the injected extension content script actually ran and could read local storage.
    try:
        isolation = script("""
          const sessionKey='__omni_e2_session_probe', localKey='__omni_e2_local_control';
          await browser.storage.session.setAccessLevel?.({accessLevel:'TRUSTED_CONTEXTS'});
          await browser.storage.session.set({[sessionKey]:'fixture-only'});
          await browser.storage.local.set({[localKey]:true});
          const trusted=(await browser.storage.session.get(sessionKey))[sessionKey]==='fixture-only';
          const localCopy=(await browser.storage.local.get(sessionKey))[sessionKey]!==undefined;
          const [result]=await browser.scripting.executeScript({
            target:{tabId:arguments[0]},
            func:async(sessionKey,localKey)=>{
              const control=(await browser.storage.local.get(localKey))[localKey]===true;
              let exposed=false;
              try{exposed=(await browser.storage.session.get(sessionKey))[sessionKey]!==undefined;}catch{}
              return {control,exposed};
            },
            args:[sessionKey,localKey],
          });
          return {trusted,localCopy,content:result.result};
        """, tab_id)
        assert isolation == {"trusted": True, "localCopy": False, "content": {"control": True, "exposed": False}}, isolation
        print("PASS FIREFOX trusted session storage and isolated content script denial", flush=True)
    finally:
        script("await browser.storage.session.remove('__omni_e2_session_probe'); await browser.storage.local.remove('__omni_e2_local_control');")
    # Native cross-document lock semantics, using the production namespace.
    # This probes the browser primitive, not a real provider mutation.
    lock_name = "omni:music-mode:listenbrainz"
    original = driver.current_window_handle
    driver.switch_to.new_window("tab")
    owner_handle = driver.current_window_handle
    compete_source = "return await navigator.locks.request(arguments[0],{ifAvailable:true},lock=>!!lock);"
    try:
        driver.get(base + "/options.html#history")
        acquired = script("""
          const name=arguments[0];
          return await new Promise((resolve,reject)=>{
            navigator.locks.request(name,{ifAvailable:true},lock=>{
              resolve(!!lock);
              return lock ? new Promise(()=>{}) : undefined;
            }).catch(reject);
          });
        """, lock_name)
        assert acquired is True
        driver.switch_to.window(original)
        assert script(compete_source, lock_name) is False
        assert script(compete_source, "omni:music-mode:lastfm") is True
        driver.switch_to.window(owner_handle)
        driver.close()
        driver.switch_to.window(original)
        wait.until(lambda d: script(compete_source, lock_name) is True)
        print("PASS FIREFOX native music mode lock contention and owner close", flush=True)
    finally:
        if owner_handle in driver.window_handles:
            driver.switch_to.window(owner_handle)
            driver.close()
        driver.switch_to.window(original)
    panel = wait.until(lambda d: d.find_element(By.CSS_SELECTOR, "section[aria-label=\"Why Didn't This Scrobble?\"]"))
    def select_media(_driver):
        select = Select(panel.find_element(By.TAG_NAME, "select"))
        label = ORIGIN + " (tab " + str(tab_id) + ")"
        if not any(option.text == label for option in select.options):
            return False
        select.select_by_visible_text(label)
        return True
    wait.until(select_media)
    wait.until(lambda d: any(reason in panel.text for reason in ["eligible", "threshold not met", "paused"]))
    seed_triage = Path("tests/browser/cs102-receipts.js").read_text().strip().removesuffix(";")
    script("return await (" + seed_triage + ")('seed', arguments[0]);", rows[0]["id"])
    triage = driver.find_element(By.CSS_SELECTOR, "section[aria-label='Uncertain delivery triage']")
    triage.find_element(By.XPATH, ".//button[normalize-space()='Refresh receipts']").click()
    def action(receipt, name):
        selector = "[aria-label='Receipt " + receipt + " webhook']"
        wait.until(lambda d: triage.find_element(By.CSS_SELECTOR, selector).find_element(
            By.XPATH, ".//button[normalize-space()='" + name + "']")).click()
    action("cs102-fixture-confirm", "Confirm")
    wait.until(lambda d: "Receipt confirmed." in triage.text)
    action("cs102-fixture-dismiss", "Dismiss")
    wait.until(lambda d: "Receipt dismissed; original uncertainty retained." in triage.text)
    action("cs102-fixture-blocked", "Retry Once")
    retry_alert = wait.until(EC.alert_is_present(), "Expected Firefox's native retry confirmation")
    assert retry_alert.text == "Check the destination first. Delivery may already have succeeded; retrying once may duplicate it. Continue?"
    retry_alert.accept()
    wait.until(lambda d: "Action blocked or stale; no retry scheduled." in triage.text)
    outcomes = script("return await (" + seed_triage + ")('outcomes');")
    assert outcomes == {"cs102-fixture-confirm": "ok", "cs102-fixture-dismiss": "uncertain", "cs102-fixture-blocked": "uncertain"}, outcomes
    script("return await (" + seed_triage + ")('cleanup');")
    print("PASS CS-102 FIREFOX live inspector, confirm, dismiss and blocked retry", flush=True)
    # CS-105: actual content capture and local resolver with external proxy blocked.
    graph_seed = Path("tests/browser/cs105-graph.js").read_text().strip().removesuffix(";")
    script("return await (" + graph_seed + ")(arguments[0]);", ORIGIN)
    for route, title, status in [("cs105Pin", "Zircon Mountain", "pending"), ("cs105Ambiguous", "Quasar Voyage", "needs-confirmation")]:
        resolution_realm = MainRealm(driver, route="/options.html#accounts")
        driver.switch_to.window(media)
        driver.get(ORIGIN + "/" + route)
        driver.find_element(By.ID, "play").click()
        wait.until(lambda d: d.execute_script("return document.querySelector('video').currentTime >= 14"))
        # The 5s processing cadence is independent of the video's currentTime.
        # Wait on actual committed resolution while the muted source stays visible.
        try:
            event = wait.until(lambda _: next(
                (row for row in snapshot(resolution_realm)["events"]
                 if row["state"]["rawTitle"] == title and row["status"] == status
                 and not row.get("startedOnly") and not row.get("resolutionPending")), False))
        finally:
            resolution_realm.close()
        driver.switch_to.window(history)
        if route == "cs105Pin":
            assert event["resolved"]["ids"]["trakt"] == 7105
        else:
            assert event["lastError"] == "ambiguous-id" and not event.get("resolved")
            tab = script("return (await browser.tabs.query({})).find(row=>row.url===arguments[0])?.id;", ORIGIN + "/" + route)
            wait.until(lambda d: any(row["reason"] == "ambiguous-id" for row in script("return await browser.runtime.sendMessage({type:'triage-inspect',tabId:arguments[0]});", tab)))
    with urlopen(ORIGIN + "/evidence", timeout=5) as response:
        evidence = json.load(response)
    assert not any(row.get("type") == "search" and row.get("query") in ["Zircon Mountain", "Quasar Voyage"] for row in evidence)
    assert not any(row.get("type") == "mutation" for row in evidence)
    print("PASS CS-105 FIREFOX offline pin and fail-closed ambiguity", flush=True)
    # CS-109: native audible primary, concurrent muted playback, and same-media reload.
    driver.switch_to.window(media)
    driver.get(ORIGIN + "/cs109Primary")
    driver.find_element(By.ID, "play").click()
    driver.execute_script("const v=document.querySelector('video');v.muted=false;v.volume=1")
    driver.switch_to.window(history)
    primary_tab = script("return (await browser.tabs.query({})).find(row=>row.url===arguments[0])?.id;", ORIGIN + "/cs109Primary")
    wait.until(lambda d: script("return (await browser.tabs.get(arguments[0])).audible;", primary_tab))
    wait.until(lambda d: any(row["key"] == "cs-109:arbitration" and row.get("primaryTab") == primary_tab for row in snapshot()["meta"]))
    driver.switch_to.new_window("tab")
    secondary = driver.current_window_handle
    driver.get(ORIGIN + "/cs109Secondary")
    driver.find_element(By.ID, "play").click()
    driver.switch_to.window(history)
    secondary_tab = script("return (await browser.tabs.query({})).find(row=>row.url===arguments[0])?.id;", ORIGIN + "/cs109Secondary")
    wait.until(lambda d: any(row["reason"] == "background-session" for row in script("return await browser.runtime.sendMessage({type:'triage-inspect',tabId:arguments[0]});", secondary_tab)))
    driver.switch_to.window(secondary)
    driver.close()
    driver.switch_to.window(history)
    wait.until(lambda d: any(row["state"]["rawTitle"] == "Saffron Lighthouse" and not row.get("startedOnly") and not row.get("resolutionPending") for row in snapshot()["events"]))
    primary_event = next(row for row in snapshot()["events"] if row["state"]["rawTitle"] == "Saffron Lighthouse")
    driver.switch_to.window(media)
    driver.refresh()
    driver.find_element(By.ID, "play").click()
    wait.until(lambda d: d.execute_script("return document.querySelector('video').currentTime >= 14"))
    driver.switch_to.window(history)
    state = snapshot()
    assert [row["id"] for row in state["events"] if row["state"]["rawTitle"] == "Saffron Lighthouse"] == [primary_event["id"]]
    secondary_rows = [row for row in state["events"] if row["state"]["rawTitle"] == "Velvet Observatory"]
    if secondary_rows:
        print("CS-109 FIREFOX SECONDARY EVIDENCE", json.dumps({
            "events": secondary_rows,
            "arbitration": next((row for row in state["meta"] if row["key"] == "cs-109:arbitration"), None),
            "sessions": [row for row in state["sessions"] if row.get("tabId") in (primary_tab, secondary_tab)],
        }), flush=True)
    assert not secondary_rows
    with urlopen(ORIGIN + "/evidence", timeout=5) as response:
        assert not any(row.get("type") == "mutation" for row in json.load(response))
    print("PASS CS-109 FIREFOX native audible arbitration and reload deduplication", flush=True)
    # CS-104: grant data categories through the disposable native profile only.
    driver.set_context("chrome")
    try:
        result = driver.execute_async_script("""
          const done=arguments[arguments.length-1];
          (async()=>{
            const {ExtensionPermissions}=ChromeUtils.importESModule('resource://gre/modules/ExtensionPermissions.sys.mjs');
            const {ExtensionParent}=ChromeUtils.importESModule('resource://gre/modules/ExtensionParent.sys.mjs');
            const extension=ExtensionParent.GlobalManager.getExtension(arguments[0]);
            await ExtensionPermissions.add(arguments[0],{permissions:[],origins:[],data_collection:arguments[1]},extension);
          })().then(()=>done({ok:true}),error=>done({error:String(error)}));
        """, ADDON, ["authenticationInfo", "websiteActivity", "websiteContent", "browsingActivity"])
        assert result.get("ok"), result
    finally:
        driver.set_context("content")
    assert script("return await browser.permissions.contains({data_collection:['authenticationInfo','websiteActivity','websiteContent','browsingActivity']});")
    category_seed = Path("tests/browser/cs104-destinations.js").read_text().strip().removesuffix(";")
    def category_call(mode):
        return script("return await (" + category_seed + ")(arguments[0], arguments[1]);", mode, ORIGIN)
    category_call("seed")
    script("return await browser.runtime.sendMessage({type:'sync-now'});")
    expected = ["hardcover", "anilist", "kosync", "ryot", "webhook"]
    WebDriverWait(driver, 90).until(lambda d: all(category_call("outcomes").get(p) == "ok" for p in expected))
    def category_count(provider):
        with urlopen(ORIGIN + "/evidence", timeout=5) as response:
            evidence = json.load(response)
        return sum(row.get("type") == "cs104" and row.get("provider") == provider for row in evidence)
    assert all(category_count(provider) == 1 for provider in expected)
    category_call("retry")
    triage.find_element(By.XPATH, ".//button[normalize-space()='Refresh receipts']").click()
    action("cs104-webhook", "Retry Once")
    retry_alert = wait.until(EC.alert_is_present(), "Expected Firefox's native retry confirmation")
    assert retry_alert.text == "Check the destination first. Delivery may already have succeeded; retrying once may duplicate it. Continue?"
    retry_alert.accept()
    WebDriverWait(driver, 60).until(lambda d: category_call("outcomes").get("webhook") == "ok")
    assert category_count("webhook") == 2
    category_call("cleanup")
    print("PASS CS-104 FIREFOX real Hardcover, AniList, KOSync, Ryot CE, Webhook and retry_once", flush=True)
    # CS-108: exercise the trusted production reconciliation entrypoint over loopback.
    import time
    reconcile_seed = Path("tests/browser/cs108-reconcile.js").read_text().strip().removesuffix(";")
    def reconcile_call(mode):
        return script("return await (" + reconcile_seed + ")(arguments[0]);", mode)
    def scan_now():
        return script("return await browser.runtime.sendMessage({type:'triage-reconcile-now'});")
    def reconciliation_evidence():
        with urlopen(ORIGIN + "/evidence", timeout=5) as response:
            return json.load(response)
    def scan_reads():
        return [row["id"] for row in reconciliation_evidence() if row.get("type") == "cs108-read"]
    before_mutations = sum(row.get("type") == "cs104" for row in reconciliation_evidence())
    reconcile_call("seed")
    try:
        assert script("return await browser.permissions.contains({origins:[arguments[0]]});", PATTERN)
        assert scan_now() is False
        cooldown = reconcile_call("state")
        assert cooldown is not None, ("No scheduler row after scan", scan_reads())
        assert cooldown["blockedUntil"] > time.time() * 1000
        assert scan_reads() == [801]
        driver.refresh()
        assert scan_now() is False
        assert reconcile_call("state")["blockedUntil"] == cooldown["blockedUntil"]
        assert scan_reads() == [801]
        time.sleep(max(0, cooldown["blockedUntil"] / 1000 - time.time()) + 1)
        assert scan_now() is True
        first = reconcile_call("state")
        assert first["watermark"] == "805"
        assert scan_reads() == [801, 801, 802, 803, 804, 805]
        driver.refresh()
        time.sleep(max(0, first["tokenUntil"] / 1000 - time.time()) + 1)
        assert scan_now() is True
        assert reconcile_call("state")["watermark"] == "806"
        assert scan_reads() == [801, 801, 802, 803, 804, 805, 806]
        assert sum(row.get("type") == "cs104" for row in reconciliation_evidence()) == before_mutations
    finally:
        reconcile_call("cleanup")
    print("PASS CS-108 FIREFOX durable Retry-After, reload and read-only AniList cursor", flush=True)
    # CS-101: real file download and Stats view, not a mocked DOM anchor.
    driver.switch_to.window(media)
    driver.close()
    driver.switch_to.window(history)
    driver.get(base + "/options.html#preferences")
    driver.set_script_timeout(120)
    multipart_restore_journey()
    total = script("return await " + Path("tests/browser/cs101-seed.js").read_text())
    assert total > 25000
    export_button = wait.until(lambda d: d.find_element(By.XPATH, "//button[normalize-space()='Export as JSON']"))
    export_button.click()
    wait.until(lambda d: d.find_element(By.XPATH, "//button[normalize-space()='Cancel export']")).click()
    wait.until(lambda d: "Export cancelled. No completed export was published." in d.find_element(By.TAG_NAME, "body").text)
    assert not list(Path(download_dir.name).glob("scrobbles-*.json"))
    driver.find_element(By.XPATH, "//button[normalize-space()='Export as JSON']").click()
    def completed_download(_driver):
        files = list(Path(download_dir.name).glob("scrobbles-*.json"))
        if len(files) != 1 or list(Path(download_dir.name).glob("*.part")):
            return False
        try:
            content = files[0].read_text(encoding="utf-8")
            data = json.loads(content)
            return (content, data)
        except (ValueError, OSError):
            return False
    content, archive = WebDriverWait(driver, 180).until(completed_download)
    assert archive["manifest"]["occurrenceCount"] == total
    assert len(archive["occurrences"]) == total
    assert sum(row["id"].startswith("cs101-") for row in archive["occurrences"]) == 25001
    assert "PRIVATE_QUERY" not in content and "PRIVATE_FRAGMENT" not in content
    driver.get(base + "/options.html#stats")
    WebDriverWait(driver, 180).until(lambda d: d.find_elements(By.CSS_SELECTOR, ".tiles .value")[0].text == str(total))
    assert driver.find_elements(By.CSS_SELECTOR, ".tiles .value")[2].text == "25001"
    print("PASS CS-101 FIREFOX real export download, cancellation and exact Stats total", total, flush=True)
    encrypted_sync_journey()
finally:
    driver.quit()
    download_dir.cleanup()
