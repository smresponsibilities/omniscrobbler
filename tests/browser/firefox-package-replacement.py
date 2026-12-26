"""Install two different attested Firefox ZIPs into one real disposable profile."""
import json
import os
import shutil
import subprocess
import tempfile
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from urllib.parse import quote

from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service
from selenium.webdriver.support.ui import WebDriverWait

from firefox_bidi import MainRealm
from firefox_package_proof import ADDON_ID, verify_archive, verify_served_package

DRIVER = os.environ.get("GECKODRIVER") or shutil.which("geckodriver")
PATTERN = "http://127.0.0.1/*"
TITLE = "Same profile replacement fixture"


def package(prefix):
    archive = Path(os.environ[prefix + "_ARCHIVE"]).resolve(strict=True)
    stamp = json.loads(Path(os.environ[prefix + "_STAMP"]).read_text())
    proof = verify_archive(archive, stamp, os.environ[prefix + "_SHA"])
    return archive, stamp, proof


old, old_stamp, old_proof = package("E2_PRIOR_FIREFOX")
new, new_stamp, new_proof = package("E2_CANDIDATE_FIREFOX")
assert old_proof["sha"] != new_proof["sha"] and old_proof["memberDigest"] != new_proof["memberDigest"]


def new_view(driver, route):
    handles = set(driver.window_handles)
    driver.set_context("chrome")
    try:
        target = driver.execute_script("""
          const {ExtensionParent}=ChromeUtils.importESModule('resource://gre/modules/ExtensionParent.sys.mjs');
          const extension=ExtensionParent.GlobalManager.getExtension(arguments[0]);
          const url=new URL('options.html'+arguments[1],extension.baseURI.spec).href;
          gBrowser.selectedTab=gBrowser.addTab(url,{
            triggeringPrincipal:Services.scriptSecurityManager.getSystemPrincipal(),
          });
          return url;
        """, ADDON_ID, route)
    finally:
        driver.set_context("content")
    wait = WebDriverWait(driver, 15)
    driver.switch_to.window(wait.until(
        lambda d: next(iter(set(d.window_handles) - handles), False)))
    wait.until(lambda d: d.current_url == target)
    return driver.current_window_handle, target.split("/options.html", 1)[0]


def control(driver, label):
    return WebDriverWait(driver, 15).until(lambda d: next(
        (el for el in d.find_elements(By.XPATH, "//button[normalize-space()=" + json.dumps(label) + "]")
         if el.is_enabled() and el.is_displayed()), False))


def native_allow(driver, origin):
    control(driver, "Allow " + PATTERN).send_keys(Keys.ENTER)
    driver.set_context("chrome")
    try:
        wait = WebDriverWait(driver, 15)
        wait.until(lambda d: d.execute_script("""
          const selected=gBrowser.selectedBrowser, id='addon-webext-permissions';
          const prompt=PopupNotifications.getNotification(id,selected), panel=PopupNotifications.panel;
          const nodes=[...panel.children].filter(n=>n.getAttribute('popupid')===id&&!n.hidden);
          const entry=nodes[0];
          return Boolean(prompt?.browser===selected&&panel.state==='open'&&nodes.length===1&&
            selected.currentURI.spec.startsWith(arguments[0]+'/options.html?grant=')&&
            entry.getAttribute('name')==='OmniScrobbler'&&entry.getAttribute('icon')===arguments[0]+'/icon/32.png'&&
            entry.button?.label==='Allow'&&entry.secondaryButton?.label==='Deny'&&
            entry.querySelector('#addon-webext-perm-list-required')?.textContent.includes('127.0.0.1'));
        """, origin))
        driver.find_element(By.CSS_SELECTOR,
            "#addon-webext-permissions-notification .popup-notification-primary-button").send_keys(Keys.SPACE)
        wait.until(lambda d: d.execute_script("return PopupNotifications.panel.state==='closed'"))
    finally:
        driver.set_context("content")


def read(pane):
    state = json.loads(pane.evaluate("""
      (async()=>{
        const [grants,scopes,settings]=await Promise.all([browser.permissions.getAll(),
          browser.scripting.getRegisteredContentScripts(),
          browser.storage.local.get(['trackedSiteIntent','siteAccessRecovery'])]);
        const result={grants:grants.origins.sort(),scripts:scopes.map(v=>v.id).sort(),
            intent:settings.trackedSiteIntent??[],recovery:settings.siteAccessRecovery??[],events:[],sessions:[],jobs:0,receipts:0};
        if (!(await indexedDB.databases()).some(v=>v.name==='omniscrobbler-ledger')) return JSON.stringify(result);
        const db=await new Promise((yes,no)=>{const q=indexedDB.open('omniscrobbler-ledger');
          q.onsuccess=()=>yes(q.result);q.onerror=()=>no(q.error);});
        try{
          return await new Promise((yes,no)=>{
            const t=db.transaction(['events','sessions','queue','receipts']);
            const events=t.objectStore('events').getAll(), sessions=t.objectStore('sessions').getAll(),
              jobs=t.objectStore('queue').count(), receipts=t.objectStore('receipts').count();
            t.oncomplete=()=>yes(JSON.stringify({...result,events:events.result,sessions:sessions.result,
              jobs:jobs.result,receipts:receipts.result}));
            t.onabort=()=>no(t.error);
          });
        }finally{db.close();}
      })()
    """))
    assert state["jobs"] == state["receipts"] == 0
    return state


class Fixture(BaseHTTPRequestHandler):
    media: bytes

    def do_GET(self):
        if self.path == "/play":
            body = (f"""<!doctype html><title>{TITLE}</title>
                <video muted controls preload=auto width=480 height=270 src=/video.webm></video>
                <button onclick="document.querySelector('video').play()">Start test video</button>
                <script>window.originalDocument=crypto.randomUUID()</script>""").encode()
            kind = "text/html; charset=utf-8"
        elif self.path == "/video.webm":
            body, kind = self.media, "video/webm"
        else:
            self.send_error(404)
            return
        self.send_response(200)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *_):
        pass


def run(root):
    profile = root / "profile"
    profile.mkdir()
    media = root / "generated-silent.webm"
    subprocess.run(["ffmpeg","-hide_banner","-loglevel","error","-f","lavfi","-i",
                    "color=c=teal:s=160x90:r=5","-t","80","-an","-c:v","libvpx-vp9",str(media)],
                   check=True,timeout=25)
    Fixture.media = media.read_bytes()
    opts = Options()
    opts.binary_location = os.environ["FIREFOX_BINARY"]
    opts.add_argument("-headless")
    opts.add_argument("-profile")
    opts.add_argument(str(profile))
    opts.set_capability("webSocketUrl", True)
    opts.set_preference("network.proxy.type", 1)
    for scheme in ("http", "ssl"):
        opts.set_preference("network.proxy." + scheme, "127.0.0.1")
        opts.set_preference("network.proxy." + scheme + "_port", 1)
    opts.set_preference("network.proxy.no_proxies_on", "127.0.0.1")
    with ThreadingHTTPServer(("127.0.0.1", 0), Fixture) as server, webdriver.Firefox(
            options=opts,service=Service(executable_path=DRIVER,service_args=["--allow-system-access"])) as driver:
        thread = Thread(target=server.serve_forever,daemon=True)
        thread.start()
        try:
            wait = WebDriverWait(driver, 18)
            assert Path(driver.capabilities["moz:profile"]).resolve() == profile
            browser = driver.capabilities["browserVersion"]
            assert browser == os.environ["E2_EXPECTED_FIREFOX_VERSION"]
            assert driver.install_addon(str(old),temporary=True) == ADDON_ID
            _, origin = new_view(driver,"?grant=" + quote(PATTERN,safe="") + "#sites")
            verify_served_package(driver,old_stamp["files"])
            native_allow(driver,origin)
            new_view(driver,"#history")
            with_realm = MainRealm(driver,"/options.html#history")
            try:
                assert wait.until(lambda _: read(with_realm)["intent"] == [PATTERN])
                assert not read(with_realm)["events"]
                driver.switch_to.new_window("tab")
                play = driver.current_window_handle
                driver.get(f"http://127.0.0.1:{server.server_port}/play")
                marker = wait.until(lambda d: d.execute_script("return window.originalDocument"))
                control(driver,"Start test video").send_keys(Keys.ENTER)
                first = wait.until(lambda _: state if (state:=read(with_realm))["events"] else False)
                row = first["events"][0]
                assert len(first["events"]) == 1 and row["startedOnly"] is True
                assert row["state"]["rawTitle"] == TITLE and row["state"]["position"] < 10
                assert first["intent"] == first["grants"] == first["scripts"] == [PATTERN]
            finally:
                with_realm.close()
            assert driver.current_window_handle == play
            assert driver.install_addon(str(new),temporary=True) == ADDON_ID
            _, candidate_origin = new_view(driver,"#history")
            assert candidate_origin == origin
            verify_served_package(driver,new_stamp["files"])
            wait.until(lambda d: TITLE in d.find_element(By.TAG_NAME,"body").text)
            candidate = MainRealm(driver,"/options.html#history")
            try:
                assert wait.until(lambda _: read(candidate)["scripts"] == [PATTERN])
                after = read(candidate)
                assert after["events"] == first["events"] and after["intent"] == after["grants"] == [PATTERN]
                driver.switch_to.window(play)
                assert driver.execute_script("return window.originalDocument") == marker
                # A real same-document player pause/resume is a data-plane heartbeat, not a reload.
                driver.execute_script("document.querySelector('video').pause()")
                control(driver,"Start test video").send_keys(Keys.ENTER)
                latest = wait.until(lambda _: state if (state:=read(candidate))["events"][0]["state"]["position"] >
                                    row["state"]["position"] + 0.25 else False)
                assert [v["id"] for v in latest["events"]] == [row["id"]]
                assert driver.execute_script("return window.originalDocument") == marker
                assert not latest["recovery"]
                new_view(driver,"#sites")
                control(driver,"Manage tracked sites (1)").send_keys(Keys.ENTER)
                control(driver,"Revoke").send_keys(Keys.ENTER)

                def revoked(_driver):
                    current = read(candidate)
                    return (not any(current[key] for key in ("grants","scripts","intent","recovery","sessions"))
                            and current)

                stopped = wait.until(revoked)
                assert [v["id"] for v in stopped["events"]] == [row["id"]]
                driver.switch_to.window(play)
                position = driver.execute_script("return document.querySelector('video').currentTime")
                driver.execute_script("dispatchEvent(new Event('scroll'))")
                wait.until(lambda d: d.execute_script(
                    "return document.querySelector('video').currentTime") > position + 0.8)
                time.sleep(0.4)
                assert read(candidate) == stopped, "Revoked site still changed the real ledger"
                assert driver.execute_script("return window.originalDocument") == marker
                assert verify_archive(old,old_stamp,old_proof["sha"]) == old_proof
                assert verify_archive(new,new_stamp,new_proof["sha"]) == new_proof
                receipt={"status":"PASS","previous":old_proof,"candidate":new_proof,
                         "browserVersion":browser,"sameProfile":True,"sameExtensionOrigin":True,
                         "samePlayerDocument":True,"sameDurableOccurrence":True,"freshProgress":True,
                         "grantCountAfterReplacement":len(latest["grants"]),"revocationStoppedCapture":True,
                         "jobs":latest["jobs"],"receipts":latest["receipts"],"storeSigned":False}
                if report:=os.environ.get("E2_FIREFOX_RELEASE_REPORT"):
                    with Path(report).open("x") as handle:
                        json.dump(receipt,handle,indent=2)
                        handle.write("\n")
                print(json.dumps(receipt,indent=2))
            finally:
                candidate.close()
        finally:
            server.shutdown()
            thread.join(timeout=2)


with tempfile.TemporaryDirectory(prefix="omni-package-replacement-") as folder:
    run(Path(folder).resolve())
