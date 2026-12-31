"""Production Firefox UI acceptance: real temporary add-on, no provider network."""
import hashlib
import json
import os
from pathlib import Path
from urllib.request import urlopen

from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service
from selenium.webdriver.support.ui import Select, WebDriverWait

ADDON = "omniscrobbler@shivammahajan.com"
BASE = ""
TABS = [
    ("sites", "Sites", "Tracked sites"),
    ("history", "History", "History"),
    ("library", "Library", "Library"),
    ("learning", "Learning", "Learning · local pilot"),
    ("journal", "Journal", "Private journal · manual pilot"),
    ("stats", "Stats", "Activity"),
    ("accounts", "Accounts", "Accounts"),
    ("preferences", "Preferences", "Appearance and page notifications"),
]
out = Path(os.environ["E2_EVIDENCE_DIR"])
out.mkdir(parents=True, exist_ok=True)
stamp = json.loads(Path(os.environ["E2_BUILD_STAMP"]).read_text())
journey = os.environ.get("E2_FIREFOX_JOURNEY")
capture_only = journey == "capture-history"
identification_only = journey == "listenbrainz-identification"
axe = "" if identification_only else Path(os.environ["E2_AXE"]).read_text()
options = Options()
options.add_argument("-headless")
options.set_preference("network.proxy.type", 1)
options.set_preference("network.proxy.http", "127.0.0.1")
options.set_preference("network.proxy.http_port", 1)
options.set_preference("network.proxy.ssl", "127.0.0.1")
options.set_preference("network.proxy.ssl_port", 1)
# The only direct destination is a disposable localhost server, never a provider.
options.set_preference("network.proxy.no_proxies_on", "127.0.0.1")
driver = webdriver.Firefox(options=options, service=Service(service_args=["--allow-system-access"], log_output=str(out / "geckodriver.log")))
driver.set_script_timeout(30)
wait = WebDriverWait(driver, 15)
results = []


def heading(text):
    # WebDriver rendered text applies CSS text-transform. Match the semantic DOM
    # heading and independently require it to be visible.
    return wait.until(lambda d: next((e for e in d.find_elements(By.CSS_SELECTOR, "h1,h2,h3")
                                     if e.is_displayed() and e.get_property("textContent").strip() == text), False))


def open_extension_page(path):
    # Firefox 153+ restricts direct content-context privileged navigation.
    # Use browser UI only to open our own test extension, then return to content.
    target = BASE + path
    previous = driver.current_window_handle
    before = set(driver.window_handles)
    driver.set_context("chrome")
    try:
        driver.execute_script("""
            gBrowser.selectedTab = gBrowser.addTab(arguments[0], {
              triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal(),
            });
        """, target)
    finally:
        driver.set_context("content")
    opened = wait.until(lambda d: next(iter(set(d.window_handles) - before), False))
    driver.switch_to.window(opened)
    wait.until(lambda d: d.current_url == target and d.execute_script(
        "return document.readyState === 'complete'"))
    driver.switch_to.window(previous)
    driver.close()
    driver.switch_to.window(opened)
    assert set(driver.window_handles) == (before - {previous}) | {opened}


def go(tab, label, title):
    open_extension_page("/options.html#" + tab)
    heading(title)
    active = driver.find_elements(By.CSS_SELECTOR, 'nav[aria-label="Settings sections"] [aria-current="page"]')
    assert len(active) == 1 and active[0].is_displayed() and active[0].get_property("textContent").strip() == label


def screen(name, *, capture=False):
    geometry = driver.execute_script(
        "return {viewport:document.documentElement.clientWidth,content:document.documentElement.scrollWidth};"
    )
    driver.save_full_page_screenshot(str(out / (name + ".png")))
    driver.execute_script(axe)
    audit = driver.execute_async_script("""
        const done=arguments[arguments.length-1];
        axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa']}})
        .then(r=>done({violations:r.violations.map(v=>({id:v.id,impact:v.impact,
          nodes:v.nodes.map(n=>({target:n.target,failureSummary:n.failureSummary}))})),
          incomplete:r.incomplete.map(v=>({id:v.id,count:v.nodes.length}))}))
        .catch(e=>done({error:String(e)}));
    """)
    (out / (name + "-axe.json")).write_text(json.dumps(audit, indent=2))
    assert "error" not in audit, audit
    audited = audit["violations"]
    blocking = [row for row in audited if row["impact"] in ("serious", "critical")] if capture else audited
    assert not blocking, blocking
    assert geometry["content"] <= geometry["viewport"] + 1, geometry
    return geometry


def check(name, action):
    try:
        results.append({"name": name, "status": "PASS", "details": action()})
    except Exception as error:
        results.append({"name": name, "status": "FAIL", "error": str(error)})
        try:
            driver.save_screenshot(str(out / (name + "-failure.png")))
        except Exception:
            pass
    print(results[-1], flush=True)


def set_theme(theme):
    go(*TABS[-1])
    select = wait.until(lambda d: next((e for e in d.find_elements(By.CSS_SELECTOR, "select")
                                        if e.is_enabled() and any(o.get_attribute("value") == theme
                                            for o in Select(e).options)), False))
    Select(select).select_by_value(theme)
    driver.find_element(By.XPATH, "//button[normalize-space()='Save preferences']").click()
    wait.until(lambda d: "Saved. Appearance" in d.find_element(By.TAG_NAME, "body").text)


def field(label):
    return wait.until(lambda d: next((e for e in d.find_elements(
        By.XPATH, "//label[normalize-space(text())=" + json.dumps(label) + "]//input | //label[normalize-space(text())=" + json.dumps(label) + "]//select")
        if e.is_displayed() and e.is_enabled()), False))


def click_text(text, tag="button"):
    wait.until(lambda d: next((e for e in d.find_elements(By.TAG_NAME, tag)
                              if e.is_displayed() and e.is_enabled()
                              and e.get_property("textContent").strip() == text), False)).click()


def contains_text(text):
    wait.until(lambda d: text in d.find_element(By.TAG_NAME, "body").text)


def fill(label, value):
    element = field(label)
    element.clear()
    element.send_keys(value)


def firefox_navigation():
    go(*TABS[0])
    skip = driver.find_element(By.CSS_SELECTOR, ".skip")
    driver.execute_script("arguments[0].focus()", skip)
    skip.send_keys(Keys.ENTER)
    assert driver.execute_script("return document.activeElement.id") == "settings-content"
    for tab, label, title in TABS:
        click_text(label, "a")
        heading(title)
        assert driver.current_url.endswith("#" + tab)
    driver.refresh()
    heading(TABS[-1][2])
    return screen("firefox-navigation")


def firefox_site_search():
    go(*TABS[0])
    element = wait.until(lambda d: d.find_element(By.CSS_SELECTOR, '[aria-label="Filter preloaded sites"]'))
    element.send_keys("zzzz-no-fixture-match")
    contains_text("No preloaded sites match that filter.")
    element.clear()
    element.send_keys("MangaDex")
    wait.until(lambda d: d.find_element(By.XPATH,
        "//label[.//span[normalize-space()='MangaDex']]//input[@type='checkbox']"))
    return screen("firefox-site-search")


def firefox_bookmark():
    go(*TABS[4])
    click_text("PDF page bookmarks · manual", "summary")
    fill("PDF title", "Firefox PDF fixture")
    fill("Current page", "3")
    fill("Total pages", "10")
    click_text("Save page bookmark")
    contains_text("Manual page bookmark saved.")
    driver.refresh()
    click_text("PDF page bookmarks · manual", "summary")
    contains_text("Page 3 / 10")
    click_text("Edit page")
    fill("Current page", "4")
    click_text("Save page bookmark")
    contains_text("Page 4 / 10")
    click_text("Remove bookmark")
    wait.until(lambda d: d.switch_to.alert).dismiss()
    contains_text("Firefox PDF fixture")
    click_text("Remove bookmark")
    wait.until(lambda d: d.switch_to.alert).accept()
    contains_text("Bookmark removed.")
    return screen("firefox-pdf-bookmark")


def firefox_native_import():
    go(*TABS[4])
    click_text("Native media observations · platform pilot", "summary")
    file = out / "firefox-native-fixture.jsonl"
    file.write_text(json.dumps(dict(version=1, source="music-applescript", app="com.apple.Music",
        title="Firefox fixture", artist="Fixture", position=5, duration=100,
        playing=True, at=1700000000000)), encoding="utf-8")
    field("Native media JSONL file").send_keys(str(file.resolve()))
    contains_text("1 new of 1 observations")
    click_text("Import native observations")
    contains_text("1 observations imported.")
    driver.refresh()
    click_text("Native media observations · platform pilot", "summary")
    field("Native media JSONL file").send_keys(str(file.resolve()))
    contains_text("0 new of 1 observations")
    button = driver.find_element(By.XPATH, "//button[normalize-space()='Import native observations']")
    assert not button.is_enabled()
    click_text("Clear native observations…")
    wait.until(lambda d: d.switch_to.alert).accept()
    contains_text("0 native observations")
    return screen("firefox-native-import")


def provision_origin(pattern):
    driver.set_context("chrome")
    try:
        granted = driver.execute_async_script("""
            const id = arguments[0], origin = arguments[1], done = arguments[arguments.length-1];
            (async () => {
              const {ExtensionPermissions} = ChromeUtils.importESModule(
                'resource://gre/modules/ExtensionPermissions.sys.mjs');
              const extension = WebExtensionPolicy.getByID(id).extension;
              await ExtensionPermissions.add(id, {permissions:[], origins:[origin], data_collection:[]}, extension);
              return true;
            })().then(done, error => done({error:String(error)}));
        """, ADDON, pattern)
    finally:
        driver.set_context("content")
    assert granted is True, granted


def firefox_permission_revocation():
    go(*TABS[0])
    pattern = "https://ci-permission.invalid/*"
    def contains():
        return driver.execute_async_script("""
            browser.permissions.contains({origins:[arguments[0]]})
              .then(arguments[arguments.length-1]);
        """, pattern)
    assert contains() is False
    provision_origin(pattern)
    wait.until(lambda _: contains() is True)
    removed = driver.execute_async_script("""
        browser.permissions.remove({origins:[arguments[0]]})
          .then(arguments[arguments.length-1]);
    """, pattern)
    assert removed is True
    wait.until(lambda _: contains() is False)
    driver.refresh()
    heading(TABS[0][2])
    assert contains() is False
    return screen("firefox-permission-revocation")



def firefox_five_format_migration():
    from pathlib import Path
    from tempfile import TemporaryDirectory

    fixtures = json.loads(
        (Path(__file__).parent / "fixtures" / "five-format-migration.json").read_text(encoding="utf-8")
    )
    go(*TABS[4])
    click_text("Import or restore journal data", "summary")
    click_text("Review a migration file", "summary")
    with TemporaryDirectory() as temp:
        for source, name, contents in fixtures:
            file_path = Path(temp) / name
            file_path.write_text(contents, encoding="utf-8")
            Select(field("Migration source")).select_by_value(source)
            field("Migration file").send_keys(str(file_path))
            contains_text("1 new · 0 skipped")
            click_text("Import reviewed records")
            contains_text("1 records imported locally.")
            field("Migration file").send_keys(str(file_path))
            contains_text("0 new · 1 skipped")
            click_text("Undo last migration import")
            wait.until(lambda d: d.switch_to.alert).accept()
            contains_text("Migration import undone.")
            field("Migration file").send_keys(str(file_path))
            contains_text("1 new · 0 skipped")
    return {"formats": len(fixtures), "dedup": True, "undo": True}


def firefox_maloja_loopback(koito=False):
    """Exercise a real installed Options send, with only a disposable localhost destination."""
    from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
    from threading import Thread

    received = []
    category = ["authenticationInfo", "websiteActivity", "websiteContent"]
    pattern = "http://127.0.0.1/*"
    listen_key = "music-capture:v1"
    receipt_key = "music-receipts:custom-listenbrainz:v1" if koito else "music-receipts:maloja:v1"
    api_path = "/apis/listenbrainz/1/submit-listens" if koito else "/apis/mlj_1/newscrobble"
    listen_id = "ci-local-koito" if koito else "ci-local-maloja"
    listen = {
        "id": listen_id, "videoId": "abcdefghijk", "title": "Loopback Music",
        "artist": "Loopback Artist", "listenedAt": 1704067200000, "duration": 100,
        "observedSeconds": 60,
    }

    class Stub(BaseHTTPRequestHandler):
        def do_POST(self):
            length = int(self.headers.get("Content-Length", 0))
            if self.path != api_path or not 0 < length <= 4096:
                self.send_error(400)
                return
            body = json.loads(self.rfile.read(length))
            if koito and self.headers.get('Authorization') != 'Token loopback-fixture-key':
                self.send_error(401)
                return
            received.append((self.path, body))
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(b'{"status":"ok"}' if koito else b'{"status":"success"}')

        def log_message(self, *_):
            pass

    def api(code, *args):
        value = driver.execute_async_script("""
            const args = Array.from(arguments), done = args.pop();
            (async () => { """ + code + """ })()
                .then(value => done({value}), error => done({error:String(error)}));
        """, *args)
        assert "error" not in value, value
        return value["value"]

    go(*TABS[4])
    before = api("return await browser.storage.local.get(args[0]);", [listen_key, receipt_key])
    had_origin = api("return await browser.permissions.contains({origins:[args[0]]});", pattern)
    previous_data = api("return (await browser.permissions.getAll()).data_collection;", [])
    assert isinstance(previous_data, list), previous_data
    added_data = [item for item in category if item not in previous_data]
    with ThreadingHTTPServer(("127.0.0.1", 0), Stub) as server:
        worker = Thread(target=server.serve_forever, daemon=True)
        worker.start()
        try:
            driver.set_context("chrome")
            try:
                granted = driver.execute_async_script("""
                    const [id, origins, data_collection, done] = arguments;
                    (async () => {
                        const {ExtensionPermissions} = ChromeUtils.importESModule(
                            'resource://gre/modules/ExtensionPermissions.sys.mjs');
                        const extension = WebExtensionPolicy.getByID(id).extension;
                        await ExtensionPermissions.add(id, {permissions:[],origins,data_collection}, extension);
                        return true;
                    })().then(done, error => done({error:String(error)}));
                """, ADDON, [] if had_origin else [pattern], added_data)
                assert granted is True, granted
            finally:
                driver.set_context("content")
            wait.until(lambda _: api("return await browser.permissions.contains({origins:[args[0]],"
                                     "data_collection:args[1]});", pattern, category) is True)
            api("await browser.storage.local.set({[args[0]]:{version:1,sessions:{},listens:[args[1]]}});"
                "return true;", listen_key, listen)
            click_text("Maloja · one-listen delivery", "summary")
            if koito:
                Select(field("Self-hosted destination")).select_by_value("koito")
            fill("ListenBrainz-compatible server URL" if koito else "Maloja server origin", f"http://127.0.0.1:{server.server_port}")
            Select(field("Locally observed music listen")).select_by_value(listen_id)
            click_text("Review this listen")
            fill("ListenBrainz-compatible API token" if koito else "Maloja API key", "loopback-fixture-key")
            assert received == []
            click_text("Send this listen once")
            contains_text("The ListenBrainz-compatible server accepted the listen." if koito else "Maloja accepted the listen.")
            expected = {"listen_type": "single", "payload": [{
                "listened_at": 1704067200,
                "track_metadata": {"artist_name": "Loopback Artist", "track_name": "Loopback Music"},
            }]} if koito else {
                "key": "loopback-fixture-key", "artists": ["Loopback Artist"],
                "title": "Loopback Music", "duration": 60, "length": 100, "time": 1704067200,
            }
            assert received == [(api_path, expected)], "Expected one exact loopback request"
            receipts = api("return (await browser.storage.local.get(args[0]))[args[0]];", receipt_key)
            matches = [row for row in receipts if row.get("id") == listen_id]
            assert len(matches) == 1 and matches[0].get("outcome") == "accepted", matches
            assert set(matches[0]) == {"id", "at", "outcome"}, "Receipt contained unexpected fields"
            assert not driver.find_elements(By.CSS_SELECTOR, "details.maloja-disclosure input[type=password]")
            return {"destination": "loopback-only", "requests": 1, "receipt": "accepted"}
        finally:
            server.shutdown()
            worker.join(timeout=3)
            api("await browser.storage.local.remove(args[0]);"
                "await browser.storage.local.set(args[1]); return true;", [listen_key, receipt_key], before)
            if not had_origin:
                api("return await browser.permissions.remove({origins:[args[0]]});", pattern)
            if added_data:
                api("return await browser.permissions.remove({data_collection:args[0]});", added_data)


def firefox_addon_restart():
    driver.get("about:blank")
    driver.set_context("chrome")
    try:
        driver.set_script_timeout(30)
        result = driver.execute_async_script("""
            const id = arguments[0], done = arguments[arguments.length - 1];
            (async () => {
              const { AddonManager } = ChromeUtils.importESModule(
                "resource://gre/modules/AddonManager.sys.mjs");
              const addon = await AddonManager.getAddonByID(id);
              if (!addon || !addon.isActive) throw Error("Add-on inactive before restart");
              await addon.disable();
              const disabled = !addon.isActive;
              await addon.enable();
              return {disabled, enabled: addon.isActive};
            })().then(done, error => done({error: String(error)}));
        """, ADDON)
    finally:
        driver.set_context("content")
    assert result == {"disabled": True, "enabled": True}, result
    go(*TABS[1])
    assert driver.execute_script("return browser.runtime.id") == ADDON
    return screen("firefox-addon-restart")


def firefox_capture_history():
    # One loopback page and one site grant. The driver pregrant is setup, not a browser prompt test.
    origin = "http://127.0.0.1:18765"
    pattern = "http://127.0.0.1/*"
    title = "Fixture Delivery Film"
    row = (By.CSS_SELECTOR, ".title[title='Fixture Delivery Film']")
    receipt = {
        "schema": 1, "engine": "firefox", "scope": "deterministic-loopback",
        "buildSha": stamp["sha"], "minimumDurationSeconds": 60,
        "permissionDialog": "not-tested-pregranted-disposable-profile",
        "source": origin + "/deliver", "phase": "installed", "status": "FAIL",
    }

    def api(code, *args):
        result = driver.execute_async_script("""
          const args = Array.from(arguments);
          const done = args.pop();
          (async () => { """ + code + """ })()
            .then(value => done({value}), error => done({error:String(error)}));
        """, *args)
        assert "error" not in result, result
        return result["value"]

    def permitted():
        return api("return await browser.permissions.contains({origins:[args[0]]});", pattern)

    def registered():
        return api("""return (await browser.scripting.getRegisteredContentScripts())
            .some(s => s.id === args[0]);""", pattern)

    def ledger():
        return api("""
            const db=await new Promise((resolve,reject)=>{
                const r=indexedDB.open('omniscrobbler-ledger');
                r.onsuccess=()=>resolve(r.result); r.onerror=()=>reject(r.error);
            });
            try {return await new Promise((resolve,reject)=>{
                const tx=db.transaction(['events','queue','receipts']);
                const requests=Object.fromEntries(
                    ['events','queue','receipts'].map(name=>[name,tx.objectStore(name).getAll()])
                );
                tx.oncomplete=()=>resolve(Object.fromEntries(
                    Object.entries(requests).map(([name,r])=>[name,r.result])
                ));
                tx.onabort=()=>reject(tx.error);
            });}finally{db.close();}
        """)

    def visible_title():
        wait.until(lambda d: any(
            e.is_displayed() and e.get_property("textContent").strip() == title
            for e in d.find_elements(*row)
        ))

    try:
        contains_text("No scrobbles yet.")
        wait.until(lambda _: api("return (await indexedDB.databases()).some(r=>r.name==='omniscrobbler-ledger');"))
        assert permitted() is False
        assert ledger()["events"] == []
        provision_origin(pattern)
        assert permitted() is True
        go(*TABS[0])
        wait.until(lambda d: next((e for e in d.find_elements(
            By.CSS_SELECTOR, "#custom-site-address")
            if e.is_displayed() and e.is_enabled()), False)).send_keys(pattern, Keys.ENTER)
        wait.until(lambda _: registered())
        registration = api("""
            const {id,matches,js} = (await browser.scripting.getRegisteredContentScripts())
                .find(s=>s.id===args[0]);
            return {id,matches,js};
        """, pattern)
        old_tab = driver.current_window_handle
        receipt["phase"] = "source-playback"
        driver.switch_to.new_window("tab")
        driver.get(receipt["source"])
        play = wait.until(lambda d: d.find_element(By.ID, "play"))
        requested_at = driver.execute_script("return Date.now();")
        play.send_keys(Keys.ENTER)
        wait.until(lambda d: d.execute_script("""
            const v = document.querySelector('video');
            return v && !v.paused && !v.ended && v.duration >= 60 &&
                v.readyState >= 3 && v.currentTime >= 11;
        """))
        played_document = driver.current_url
        driver.close()
        driver.switch_to.window(old_tab)
        receipt["phase"] = "local-history"
        go(*TABS[1])
        visible_title()
        state = ledger()
        assert len(state["events"]) == 1 and state["queue"] == state["receipts"] == []
        event = state["events"][0]
        assert event.get("startedOnly") is True
        assert event["state"]["url"] == receipt["source"]
        assert event["state"]["rawTitle"] == title
        assert event["state"]["connectorId"] == "generic-video"
        receipt["playback"] = {
            "document": played_document, "eventSource": event["state"]["url"],
            "registration": registration, "requestedAt": requested_at,
            "observedAt": driver.execute_script("return Date.now();"),
            "createdAt": event["createdAt"], "capturedAt": event["state"]["capturedAt"],
            "paused": event["state"]["paused"],
        }
        status = Select(driver.find_element(By.CSS_SELECTOR, 'select[aria-label="Status"]'))
        status.select_by_value("completed")
        contains_text("Nothing matches that filter.")
        status.select_by_value("started")
        visible_title()
        driver.refresh()
        visible_title()
        receipt["phase"] = "installed-history-ui"
        receipt["visuals"] = []
        for theme, width in (("light", 1280), ("dark", 600)):
            set_theme(theme)
            driver.set_window_size(width, 900)
            go(*TABS[1])
            visible_title()
            geometry = screen("history-" + theme, capture=True)
            receipt["visuals"].append({
                "colorScheme": theme, "width": geometry["viewport"],
                "fits": geometry["content"] <= geometry["viewport"] + 1, "serious": [],
            })
        receipt["phase"] = "revocation"
        go(*TABS[0])
        wait.until(lambda d: d.find_element(
            By.XPATH, "//button[starts-with(normalize-space(),'Manage tracked sites')]"
        )).send_keys(Keys.ENTER)
        wait.until(lambda d: d.find_element(
            By.XPATH, "//button[normalize-space()='Revoke']"
        )).send_keys(Keys.ENTER)
        wait.until(lambda _: not permitted() and not registered())
        go(*TABS[1])
        visible_title()
        state = ledger()
        assert [row["id"] for row in state["events"]] == [event["id"]]
        assert state["queue"] == state["receipts"] == []
        with urlopen(origin + "/evidence", timeout=5) as response:
            assert json.load(response) == []
        receipt.update(status="PASS", retainedLocalEntries=1, queueRows=0, deliveryReceipts=0)
        return receipt
    finally:
        (out / "capture-history.json").write_text(json.dumps(receipt, indent=2) + "\n")


def visit(tab, label, title, name):
    go(tab, label, title)
    return screen(name)


try:
    assert driver.install_addon(str(Path(".output/firefox-mv3").resolve()), temporary=True) == ADDON
    driver.set_context("chrome")
    try:
        BASE = wait.until(lambda d: d.execute_script("""
            const policy = WebExtensionPolicy.getByID(arguments[0]);
            return policy ? policy.getURL('') : null;
        """, ADDON)).rstrip("/")
    finally:
        driver.set_context("content")
    assert BASE.startswith("moz-extension://"), BASE
    (out / "startup.json").write_text(json.dumps({
        "addon": ADDON, "base": BASE, "firefox": driver.capabilities.get("browserVersion"),
        "geckodriver": driver.capabilities.get("moz:geckodriverVersion"),
    }, indent=2))
    go(*TABS[1])
    assert driver.execute_script("return browser.runtime.id") == ADDON
    proof = driver.execute_async_script("""
        const paths=arguments[0], done=arguments[arguments.length-1];
        (async()=>{
          const files=[];
          for(const name of paths){
            const res=await fetch(browser.runtime.getURL(name),{cache:'no-store'});
            if(!res.ok)throw Error(name);
            const digest=await crypto.subtle.digest('SHA-256',await res.arrayBuffer());
            files.push([name,Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('')]);
          }
          return {files,version:browser.runtime.getManifest().version};
        })().then(done,e=>done({error:String(e)}));
    """, [name for name, _ in stamp["files"]])
    assert proof.get("files") == stamp["files"] and proof.get("version") == stamp["version"], proof
    digest = hashlib.sha256(json.dumps(proof["files"], separators=(",", ":"), ensure_ascii=False).encode()).hexdigest()
    assert digest == stamp["digest"]
    (out / "runtime.json").write_text(json.dumps({"scope": "runtime-served-byte-match",
        "sha": stamp["sha"], "digest": digest, "files": len(proof["files"])}, indent=2))
    if not capture_only:
        def listenbrainz_identification():
            from firefox_listenbrainz_identification import probe
            identification = probe(driver, BASE, stamp)
            (out / "listenbrainz-identification.json").write_text(
                json.dumps(identification, indent=2) + "\n")
            print("ListenBrainz installed Firefox loopback header", json.dumps(identification))
            assert identification["status"] == "PASS", identification
            return identification
        check("firefox-listenbrainz-identification", listenbrainz_identification)
    if capture_only:
        check("firefox-capture-history", firefox_capture_history)
    elif not identification_only:
        for theme in ("light", "dark"):
            set_theme(theme)
            for width in (1280, 600):
                driver.set_window_size(width, 900)
                for tab, label, title in TABS:
                    name = f"{theme}-{width}-{tab}"
                    check(name, lambda: visit(tab, label, title, name))
            def popup():
                open_extension_page("/popup.html")
                heading("Start tracking")
                return screen(theme + "-popup")
            check(theme + "-popup", popup)
        driver.set_window_size(1280, 900)
        for name, action in (
            ("firefox-navigation", firefox_navigation),
            ("firefox-site-search", firefox_site_search),
            ("firefox-pdf-bookmark", firefox_bookmark),
            ("firefox-native-import", firefox_native_import),
            ("firefox-addon-restart", firefox_addon_restart),
            ("firefox-permission-revocation", firefox_permission_revocation),
            ("firefox-maloja-loopback", firefox_maloja_loopback),
            ("firefox-five-format-migration", firefox_five_format_migration),
            ("firefox-koito-loopback", lambda: firefox_maloja_loopback(koito=True)),
        ):
            check(name, action)
except Exception as error:
    results.append({"name": "startup-or-harness", "status": "FAIL", "error": str(error)})
    try:
        driver.set_context("content")
        diagnostic = driver.execute_script("""
            return {url: location.href, title: document.title, ready: document.readyState,
              headings: Array.from(document.querySelectorAll('h1,h2,h3'), e => e.textContent)};
        """)
        (out / "startup-failure.json").write_text(json.dumps(diagnostic, indent=2))
        driver.save_screenshot(str(out / "startup-failure.png"))
    except Exception as diagnostic_error:
        print("Startup diagnostic failure:", diagnostic_error, flush=True)
    raise
finally:
    (out / "ui-results.json").write_text(json.dumps(results, indent=2))
    driver.quit()
assert len(results) == (1 if capture_only or identification_only else 44) and all(
    row["status"] == "PASS" for row in results
), "Firefox UI failures; inspect evidence"
