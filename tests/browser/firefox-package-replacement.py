"""Exercise exact package replacement and a disposable native version transition."""
import hashlib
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
from zipfile import ZipFile, ZipInfo

from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service
from selenium.webdriver.support.ui import WebDriverWait

from firefox_bidi import MainRealm
from firefox_package_proof import ADDON_ID, fingerprint, verify_archive, verify_served_package

DRIVER = os.environ.get("GECKODRIVER") or shutil.which("geckodriver")
PATTERN = "http://127.0.0.1/*"
INCIDENTAL = "http://localhost/*"
VERSIONED = os.environ.get("E2_FIREFOX_VERSIONED_UPGRADE") == "1"
PREDECESSOR_VERSION = "0.9.99"
# Beyond one 10-second content poll: a brief playback cannot certify no capture.
NEGATIVE_PLAYBACK_SECONDS = 11.5
TITLE = "Same profile replacement fixture"


def package(prefix):
    archive = Path(os.environ[prefix + "_ARCHIVE"]).resolve(strict=True)
    stamp = json.loads(Path(os.environ[prefix + "_STAMP"]).read_text())
    proof = verify_archive(archive, stamp, os.environ[prefix + "_SHA"])
    return archive, stamp, proof


old, old_stamp, old_proof = package("E2_PRIOR_FIREFOX")
new, new_stamp, new_proof = package("E2_CANDIDATE_FIREFOX")
assert old_proof["sha"] != new_proof["sha"] and old_proof["memberDigest"] != new_proof["memberDigest"]


def version_tuple(version):
    pieces=version.split(".")
    assert len(pieces)>=2 and all(p.isdecimal() for p in pieces), "Expected numeric release version"
    return tuple(map(int,pieces))


def fixture_predecessor(path):
    # The reference ZIP stays immutable. Only the disposable fixture's version changes.
    # It is neither a historical release nor an archive intended for end users.
    assert version_tuple(PREDECESSOR_VERSION)<version_tuple(new_proof["extensionVersion"])
    result=[]
    with ZipFile(old) as source, ZipFile(path,"x") as fixture:
        for member, expected in old_stamp["files"]:
            original=source.read(member)
            assert hashlib.sha256(original).hexdigest()==expected
            if member=="manifest.json":
                manifest=json.loads(original)
                assert manifest["browser_specific_settings"]["gecko"]["id"]==ADDON_ID
                manifest["version"]=PREDECESSOR_VERSION
                payload=(json.dumps(manifest,separators=(",",":"))+"\n").encode()
            else:
                payload=original
            digest=hashlib.sha256(payload).hexdigest()
            assert (digest!=expected)==(member=="manifest.json")
            result.append([member,digest])
            fixture.writestr(ZipInfo(member,(1980,1,1,0,0,0)),payload)
    assert len(result)==old_proof["members"]
    with ZipFile(path) as fixture, ZipFile(old) as reference:
        assert set(fixture.namelist())==set(reference.namelist())=={member for member,_ in result}
        for member,digest in result:
            assert hashlib.sha256(fixture.read(member)).hexdigest()==digest
            if member!="manifest.json":
                assert fixture.read(member)==reference.read(member)
        synthetic_manifest=json.loads(fixture.read("manifest.json"))
        original_manifest=json.loads(reference.read("manifest.json"))
        assert synthetic_manifest.pop("version")==PREDECESSOR_VERSION
        assert original_manifest.pop("version")==old_proof["extensionVersion"]
        assert synthetic_manifest==original_manifest
    with path.open("rb") as handle:
        stamp={"version":PREDECESSOR_VERSION,"memberDigest":fingerprint(result),
            "archiveSha256":hashlib.file_digest(handle,"sha256").hexdigest(),
            "members":len(result),"onlyManifestVersionChanged":True}
    return result,stamp


def addon_state(driver):
    driver.set_context("chrome")
    try:
        return driver.execute_async_script("""
          const [id,done]=arguments;
          const {AddonManager}=ChromeUtils.importESModule('resource://gre/modules/AddonManager.sys.mjs');
          AddonManager.getAddonByID(id).then(addon=>done(addon?{
            id:addon.id,version:addon.version,temporary:addon.temporarilyInstalled,
            active:addon.isActive,processId:Services.appinfo.processID,
            profile:Services.dirsvc.get('ProfD',Ci.nsIFile).path
          }:null),()=>done(null));
        """,ADDON_ID)
    finally:
        driver.set_context("content")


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


def native_allow(driver, origin, *, route="?grant=", host="127.0.0.1", label="Allow " + PATTERN):
    control(driver,label).send_keys(Keys.ENTER)
    driver.set_context("chrome")
    try:
        wait = WebDriverWait(driver, 15)
        wait.until(lambda d: d.execute_script("""
          const selected=gBrowser.selectedBrowser, id='addon-webext-permissions';
          const prompt=PopupNotifications.getNotification(id,selected), panel=PopupNotifications.panel;
          const nodes=[...panel.children].filter(n=>n.getAttribute('popupid')===id&&!n.hidden);
          const entry=nodes[0];
          return Boolean(prompt?.browser===selected&&panel.state==='open'&&nodes.length===1&&
            selected.currentURI.spec.startsWith(arguments[0]+'/options.html'+arguments[1])&&
            entry.getAttribute('name')==='OmniScrobbler'&&entry.getAttribute('icon')===arguments[0]+'/icon/32.png'&&
            entry.button?.label==='Allow'&&entry.secondaryButton?.label==='Deny'&&
            entry.querySelector('#addon-webext-perm-list-required')?.textContent.includes(arguments[2]));
        """, origin,route,host))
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
    requests: list[str] = []

    def do_GET(self):
        self.requests.append(self.path)
        if self.path in ("/play","/incidental"):
            title=TITLE if self.path=="/play" else "Incidental host must not be tracked"
            body = (f"""<!doctype html><title>{title}</title>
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
    opts.set_preference("network.proxy.no_proxies_on", "127.0.0.1,localhost" if VERSIONED else "127.0.0.1")
    opts.set_preference("network.proxy.failover_direct", False)
    with ThreadingHTTPServer(("127.0.0.1", 0), Fixture) as server, webdriver.Firefox(
            options=opts,service=Service(executable_path=DRIVER,service_args=["--allow-system-access"])) as driver:
        thread = Thread(target=server.serve_forever,daemon=True)
        thread.start()
        try:
            wait = WebDriverWait(driver, 18)
            assert Path(driver.capabilities["moz:profile"]).resolve() == profile
            browser = driver.capabilities["browserVersion"]
            browser_pid=driver.capabilities.get("moz:processID")
            assert browser == os.environ["E2_EXPECTED_FIREFOX_VERSION"]
            old_install=old
            legacy_bytes=old_stamp["files"]
            if VERSIONED:
                old_install=root/"versioned-disposable-fixture.zip"
                legacy_bytes, fixture_proof=fixture_predecessor(old_install)
            assert driver.install_addon(str(old_install),temporary=True)==ADDON_ID
            if VERSIONED:
                old_state=addon_state(driver)
                assert isinstance(browser_pid,int) and browser_pid>0
                assert old_state=={"id":ADDON_ID,"version":PREDECESSOR_VERSION,"temporary":True,
                    "active":True,"processId":browser_pid,"profile":str(profile)},old_state
            _,origin=new_view(driver,"?grant="+quote(PATTERN,safe="")+"#sites")
            verify_served_package(driver,legacy_bytes)
            if VERSIONED:
                assert driver.execute_script("return browser.runtime.getManifest().version")==PREDECESSOR_VERSION
            native_allow(driver,origin)
            expected_grants=[PATTERN]
            if VERSIONED:
                new_view(driver,"#journal")
                # This is still the immutable predecessor UI (only its manifest
                # version changed), not the candidate's renamed/tagged panel.
                panel=wait.until(lambda d:d.find_element(By.XPATH,
                    "//summary[normalize-space()='Podcasts, audiobook parts and articles · local pilot']"))
                panel.send_keys(Keys.ENTER)
                field=wait.until(lambda d:d.find_element(By.XPATH,
                    "//label[starts-with(normalize-space(),'Podcast feed URL')]/input"))
                field.send_keys(f"http://localhost:{server.server_port}/no-feed-request.xml")
                native_allow(driver,origin,route="#journal",host="localhost",label="Allow feed host access")
                wait.until(lambda d:"Podcast feed host access granted." in d.find_element(By.TAG_NAME,"body").text)
                expected_grants=sorted([PATTERN,INCIDENTAL])
            new_view(driver,"#history")
            with_realm = MainRealm(driver,"/options.html#history")
            try:
                assert wait.until(lambda _: read(with_realm)["intent"] == [PATTERN])
                assert not read(with_realm)["events"]
                if VERSIONED:
                    assert read(with_realm)["grants"]==expected_grants
                    assert read(with_realm)["scripts"]==[PATTERN]
                    driver.switch_to.new_window("tab")
                    incidental=driver.current_window_handle
                    driver.get(f"http://localhost:{server.server_port}/incidental")
                    incidental_document=wait.until(lambda d:d.execute_script("return window.originalDocument"))
                    control(driver,"Start test video").send_keys(Keys.ENTER)
                    before_incidental_downstream=wait.until(lambda d:d.execute_script(
                        "const v=document.querySelector('video'); return v.readyState>=2 && "
                        "!v.paused && v.currentTime > arguments[0] ? v.currentTime : 0",
                        NEGATIVE_PLAYBACK_SECONDS))
                    assert not read(with_realm)["events"] and not read(with_realm)["sessions"]
                    assert not any("feed" in item for item in Fixture.requests)
                    driver.execute_script("document.querySelector('video').pause()")
                driver.switch_to.new_window("tab")
                play = driver.current_window_handle
                driver.get(f"http://127.0.0.1:{server.server_port}/play")
                marker = wait.until(lambda d: d.execute_script("return window.originalDocument"))
                control(driver,"Start test video").send_keys(Keys.ENTER)
                first = wait.until(lambda _: state if (state:=read(with_realm))["events"] else False)
                row = first["events"][0]
                assert len(first["events"]) == 1 and row["startedOnly"] is True
                assert row["state"]["rawTitle"] == TITLE and row["state"]["position"] < 10
                assert first["intent"]==first["scripts"]==[PATTERN]
                assert first["grants"]==expected_grants
            finally:
                with_realm.close()
            assert driver.current_window_handle == play
            assert driver.install_addon(str(new),temporary=True)==ADDON_ID
            if VERSIONED:
                new_state=addon_state(driver)
                assert driver.capabilities.get("moz:processID")==browser_pid
                assert new_state=={**old_state,"version":new_proof["extensionVersion"]},new_state
                assert version_tuple(new_state["version"])>version_tuple(old_state["version"])
            _, candidate_origin = new_view(driver,"#history")
            assert candidate_origin == origin
            verify_served_package(driver,new_stamp["files"])
            if VERSIONED:
                assert driver.execute_script("return browser.runtime.getManifest().version")==new_proof["extensionVersion"]
            wait.until(lambda d: TITLE in d.find_element(By.TAG_NAME,"body").text)
            candidate = MainRealm(driver,"/options.html#history")
            try:
                assert wait.until(lambda _: read(candidate)["scripts"] == [PATTERN])
                after = read(candidate)
                assert after["events"]==first["events"] and after["intent"]==[PATTERN]
                assert after["grants"]==expected_grants
                if VERSIONED:
                    driver.switch_to.window(incidental)
                    assert driver.execute_script("return window.originalDocument")==incidental_document
                    previous_position=driver.execute_script("return document.querySelector('video').currentTime")
                    control(driver,"Start test video").send_keys(Keys.ENTER)
                    after_incidental_downstream=wait.until(lambda d:d.execute_script(
                        "const v=document.querySelector('video'); const elapsed=v.currentTime-arguments[0]; "
                        "return v.readyState>=2 && !v.paused && elapsed>arguments[1] ? elapsed : 0",
                        previous_position,NEGATIVE_PLAYBACK_SECONDS))
                    unauthorized=read(candidate)
                    assert unauthorized["events"]==first["events"]
                    assert unauthorized["intent"]==unauthorized["scripts"]==[PATTERN]
                    assert all(str(v.get("url","")).startswith("http://127.0.0.1:")
                        for v in unauthorized["sessions"])
                    driver.execute_script("document.querySelector('video').pause()")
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
                    expected_left=[INCIDENTAL] if VERSIONED else []
                    return (current["grants"]==expected_left and
                        not any(current[key] for key in ("scripts","intent","recovery","sessions")) and current)

                stopped = wait.until(revoked)
                assert [v["id"] for v in stopped["events"]] == [row["id"]]
                driver.switch_to.window(play)
                position = driver.execute_script("return document.querySelector('video').currentTime")
                driver.execute_script("dispatchEvent(new Event('scroll'))")
                revoked_playback=wait.until(lambda d:d.execute_script(
                    "const elapsed=document.querySelector('video').currentTime-arguments[0]; "
                    "return elapsed>arguments[1] ? elapsed : 0",
                    position,NEGATIVE_PLAYBACK_SECONDS if VERSIONED else 0.8))
                if not VERSIONED:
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
                if VERSIONED:
                    receipt.update({"scope":"exact-firefox-zip-disposable-version-upgrade",
                        "predecessor":fixture_proof,"nativeVersionChanged":True,
                        "runtimeVersionChanged":True,"sameFirefoxProcess":True,"nativeHostAllows":2,
                        "incidentalGrantNeverTracked":True,"incidentalGrantPreservedOnRevoke":True,
                        "incidentalPlaybackBeforeSeconds":before_incidental_downstream,
                        "incidentalPlaybackAfterSeconds":after_incidental_downstream,
                        "playbackAfterRevokeSeconds":revoked_playback,
                        "syntheticLoopback":True,"feedFetches":0,"realProviderSends":0})
                    assert not any("feed" in item for item in Fixture.requests)
                    assert hashlib.sha256(old_install.read_bytes()).hexdigest()==fixture_proof["archiveSha256"]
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
