"""Exercise automatic catalog resolution from an installed Plex connector, without forwarding."""
import os
import subprocess
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
from time import monotonic

from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.support.ui import Select

from firefox_lookup_policy import FIRST, SECOND, HOSTS, FIRST_HELD_AT, RELEASE_FIRST, closed_proxy_accounts

ORIGIN = "http://localhost:32400"
SCOPE = "http://localhost/*"
TITLE = "Synthetic completion policy fixture"
CONTROL = "Independent completion control fixture"
PANEL = "//details[summary[normalize-space()='Site-specific tracking and routing']]"


def run(driver, wait, navigate, decide_native_host_prompt, addon, *, scenario=None):
    with TemporaryDirectory(prefix="omni-completion-media-") as folder:
        media = Path(folder) / "synthetic.webm"
        subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-f", "lavfi",
                        "-i", "color=c=blue:s=320x180:r=12", "-t", "15", "-an",
                        "-threads", "1", "-c:v", "libvpx-vp9", str(media)], check=True)
        payload = media.read_bytes()

        class LoopbackPlayer(BaseHTTPRequestHandler):
            def do_GET(self):
                if self.path == "/synthetic.webm":
                    mime, body = "video/webm", payload
                elif self.path in ("/first", "/control"):
                    title = TITLE if self.path == "/first" else CONTROL
                    mime = "text/html; charset=utf-8"
                    body = f'''<!doctype html><title>{title}</title><h1>{title}</h1>
                       <video muted controls width="320" height="180" preload="auto"
                         src="/synthetic.webm"></video>
                       <button id="play" onclick="document.querySelector('video').play()">Play fixture</button>
                    '''.encode()
                else:
                    self.send_error(404)
                    return
                self.send_response(200)
                self.send_header("Content-Type", mime)
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, *_):
                pass

        # The product's Plex connector recognizes this port, not generic Custom sites.
        with ThreadingHTTPServer(("127.0.0.1", 32400), LoopbackPlayer) as server:
            Thread(target=server.serve_forever, daemon=True).start()
            try:
                return (scenario or journey)(driver, wait, navigate, decide_native_host_prompt, addon)
            finally:
                RELEASE_FIRST.set()
                server.shutdown()


def journey(driver, wait, navigate, decide_native_host_prompt, addon):
    navigate("/options.html#history")
    closed_proxy_accounts(driver, addon)
    assert driver.execute_async_script("""
        const done=arguments[arguments.length-1];
        browser.storage.local.get('settings').then(({settings})=>browser.storage.local.set({
          settings:{...settings,thresholds:{minDurationSeconds:5,videoThreshold:0.4}}}))
            .then(()=>done(true),()=>done(false));
    """) is True
    decide_native_host_prompt(SCOPE, allow=True)
    navigate("/options.html#sites")
    sites = driver.current_window_handle
    assert wait.until(lambda d: d.execute_async_script("""
        const done=arguments[arguments.length-1], pattern=arguments[0];
        Promise.all([browser.permissions.contains({origins:[pattern]}),
          browser.scripting.getRegisteredContentScripts({ids:[pattern]})])
            .then(([granted,scripts])=>done(granted&&scripts.length===1),()=>done(false));
    """, SCOPE))
    wait.until(lambda d: d.find_element(By.XPATH, PANEL + "/summary")).send_keys(Keys.ENTER)
    driver.find_element(By.XPATH, PANEL + "//input[@type='url']").send_keys(ORIGIN)
    Select(driver.find_element(By.XPATH, PANEL + "//select")).select_by_value("local")
    wait.until(lambda d: d.find_element(
        By.XPATH, PANEL + "//button[normalize-space()='Save site policy']").is_enabled())

    def play(path):
        driver.switch_to.new_window("tab")
        driver.get(ORIGIN + path)
        wait.until(lambda d: d.find_element(By.ID, "play")).send_keys(Keys.ENTER)
        wait.until(lambda d: d.execute_script("""
            const v=document.querySelector('video');
            return v.currentTime>=1 && document.hasFocus() && v.readyState>=3;
        """), "The local Plex fixture did not actually play")

    def snapshot():
        return driver.execute_async_script("""
            const done=arguments[arguments.length-1], open=indexedDB.open('omniscrobbler-ledger');
            open.onerror=()=>done(null);
            open.onsuccess=()=>{
              const db=open.result, stores=['events','queue','receipts'];
              const tx=db.transaction(stores), reads=stores.map(n=>tx.objectStore(n).getAll());
              tx.oncomplete=()=>{db.close();done(Object.fromEntries(stores.map((n,i)=>[n,reads[i].result])));};
              tx.onabort=()=>{db.close();done(null);};
            };
        """)

    def event_for(title, settled):
        current = snapshot()
        if current:
            assert not current["queue"] and not current["receipts"], current
            return next((row for row in current["events"] if row["state"]["rawTitle"] == title
                         and row["state"]["connectorId"] == "plex" and not row.get("startedOnly")
                         and bool(row.get("resolutionPending")) != settled), False)
        return False

    play("/first")
    wait.until(lambda d: FIRST in HOSTS, "Real Plex completion never reached first catalog proxy")
    assert SECOND not in HOSTS
    driver.switch_to.window(sites)
    before = wait.until(lambda d: event_for(TITLE, settled=False))
    try:
        driver.find_element(By.XPATH, PANEL + "//button[normalize-space()='Save site policy']").send_keys(Keys.ENTER)
        wait.until(lambda d: "Saved for future capture" in d.find_element(By.XPATH, PANEL).text)
        assert driver.execute_async_script("""
            const done=arguments[arguments.length-1], origin=arguments[0];
            browser.storage.local.get('site-policy:v1').then(r=>done(
              r['site-policy:v1'].some(p=>p.origin===origin && p.destinations?.length===0)));
        """, ORIGIN) is True
        assert FIRST_HELD_AT and monotonic() - FIRST_HELD_AT[0] < 10, (
            "Policy must commit while the first request is still held", FIRST_HELD_AT)
        assert SECOND not in HOSTS
    finally:
        RELEASE_FIRST.set()
    finished = wait.until(lambda d: event_for(TITLE, settled=True))
    assert finished["id"] == before["id"] and finished["state"] == before["state"]
    if os.environ.get("EXPECT_OLD_COMPLETION_FANOUT") == "1":
        assert SECOND in HOSTS, HOSTS
        print(f"RED exact Firefox {driver.capabilities['browserVersion']}: completed Plex fixture "
              "started a second catalog CONNECT after Local only was saved during the first")
        return None

    assert SECOND not in HOSTS, HOSTS
    assert finished["status"] == "pending" and finished.get("destinationIds") == [], finished
    assert not finished.get("resolved")
    first_before, second_before = HOSTS.count(FIRST), HOSTS.count(SECOND)
    driver.find_element(By.XPATH, PANEL + "//button[normalize-space()='Remove policy']").send_keys(Keys.ENTER)
    wait.until(lambda d: "Site now inherits global settings." in d.find_element(By.XPATH, PANEL).text)
    play("/control")
    wait.until(lambda d: HOSTS.count(FIRST)>first_before and HOSTS.count(SECOND)>second_before)
    driver.switch_to.window(sites)
    wait.until(lambda d: event_for(CONTROL, settled=True))
    navigate("/options.html#history")
    wait.until(lambda d: TITLE in d.find_element(By.TAG_NAME, "body").text and CONTROL in
               d.find_element(By.TAG_NAME, "body").text)
    assert event_for(TITLE, settled=True) == finished
    print(f"PASS exact Firefox {driver.capabilities['browserVersion']}: real Plex fixture completion "
          "kept only the durable local row after in-flight routing changed; fresh occurrence reached both "
          "closed-proxy controls, no forwarding or delivery")
    return {"nativeTrackingGrant": True, "exactConnector": "plex", "firstConnectHeld": True,
            "localOnlySavedInFlight": True, "secondConnectAfterPolicy": 0, "durableLocalHistory": True,
            "noNewResolution": True, "freshControlReachedBothCatalogs": True, "providerForwarding": 0,
            "queuedDeliveries": 0}
