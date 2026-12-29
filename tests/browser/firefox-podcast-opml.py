"""Exact Firefox package: native consent and a real loopback-only podcast/OPML journey."""
from collections import Counter
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import tempfile
from threading import Thread

from selenium import webdriver
from selenium.common.exceptions import TimeoutException
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service
from selenium.webdriver.support.ui import Select, WebDriverWait

from firefox_package_proof import ADDON_ID, verify_archive, verify_served_package

ARCHIVE = Path(os.environ["E2_FIREFOX_RELEASE_ARCHIVE"]).resolve(strict=True)
STAMP = json.loads(Path(os.environ["E2_BUILD_STAMP"]).read_text())
PACKAGE = verify_archive(ARCHIVE, STAMP, os.environ["E2_RELEASE_SOURCE_SHA"])
PATTERN = "http://127.0.0.1/*"
requests = []
first_episode_title = "First fixture episode"


class Feed(BaseHTTPRequestHandler):
    def do_GET(self):
        requests.append((self.path, bool(self.headers.get("Cookie") or self.headers.get("Authorization"))))
        data = {
            "/first.xml": ("First fixture feed", "first-fixture-guid", first_episode_title),
            "/second.xml": ("Second fixture feed", "second-fixture-guid", "Second fixture episode"),
            "/third.xml": ("Third fixture feed", "third-fixture-guid", "Third fixture episode"),
        }.get(self.path)
        if not data:
            self.send_error(404)
            return
        title, guid, episode = data
        body = (f'<?xml version="1.0"?><rss version="2.0"><channel><title>{title}</title>'
                f'<item><guid>{guid}</guid><title>{episode}</title></item></channel></rss>').encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/rss+xml")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *_args):
        pass


opts = Options()
opts.binary_location = os.environ["FIREFOX_BINARY"]
opts.add_argument("-headless")
opts.set_preference("network.proxy.type", 1)
opts.set_preference("network.proxy.no_proxies_on", "127.0.0.1")
opts.set_preference("network.proxy.failover_direct", False)
for scheme in ("http", "ssl"):
    opts.set_preference("network.proxy." + scheme, "127.0.0.1")
    opts.set_preference("network.proxy." + scheme + "_port", 1)

with ThreadingHTTPServer(("127.0.0.1", 0), Feed) as server, tempfile.TemporaryDirectory(
    prefix="omni-podcast-opml-"
) as scratch:
    Thread(target=server.serve_forever, daemon=True).start()
    origin = f"http://127.0.0.1:{server.server_port}"
    first, second = origin + "/first.xml", origin + "/second.xml"
    with webdriver.Firefox(options=opts, service=Service(
        executable_path=os.environ["GECKODRIVER"], service_args=["--allow-system-access"],
    )) as driver:
        assert driver.capabilities["browserVersion"] == os.environ["E2_EXPECTED_FIREFOX_VERSION"]
        assert driver.install_addon(str(ARCHIVE), temporary=True) == ADDON_ID
        wait = WebDriverWait(driver, 12)
        driver.set_context("chrome")
        target = driver.execute_script("""
          const {ExtensionParent}=ChromeUtils.importESModule('resource://gre/modules/ExtensionParent.sys.mjs');
          const addon=ExtensionParent.GlobalManager.getExtension(arguments[0]);
          if (!addon?.temporarilyInstalled) throw new Error('Expected disposable installation');
          const target=addon.baseURI.spec+'options.html#journal';
          gBrowser.selectedTab=gBrowser.addTab(target,{
            triggeringPrincipal:Services.scriptSecurityManager.getSystemPrincipal()});
          return target;
        """, ADDON_ID)
        driver.set_context("content")
        driver.switch_to.window(wait.until(lambda d: d.window_handles[-1] if len(d.window_handles)==2 else False))
        wait.until(lambda d: d.current_url==target)
        verify_served_package(driver, STAMP["files"])

        def enabled(xpath):
            return wait.until(lambda d: next((el for el in d.find_elements(By.XPATH, xpath)
                if el.is_displayed() and el.is_enabled()), False))

        def seen(value):
            return wait.until(lambda d: d.find_element(By.TAG_NAME, "body").text.find(value)>=0, value)

        def press(label):
            enabled(f"//button[normalize-space()='{label}']").send_keys(Keys.ENTER)

        def field(label, tag="input", *, displayed=True):
            xpath = f"//label[starts-with(normalize-space(),'{label}')]/descendant::{tag}[1]"
            if displayed:
                return enabled(xpath)
            return wait.until(lambda d: d.find_element(By.XPATH,xpath))

        def local_state():
            state=driver.execute_async_script("""
              const done=arguments[arguments.length-1];
              (async()=>{
                const [permissions,scripts,stored]=await Promise.all([
                  browser.permissions.getAll(),browser.scripting.getRegisteredContentScripts(),
                  browser.storage.local.get(['trackedSiteIntent','podcast-feeds:v1'])]);
                const db=await new Promise((ok,no)=>{
                  const r=indexedDB.open('omniscrobbler-ledger');
                  r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error);
                });
                try {
                  const stores=['events','sessions','queue','receipts'];
                  const counts=await new Promise((ok,no)=>{
                    const t=db.transaction(stores);
                    const reads=stores.map(store=>t.objectStore(store).count());
                    t.oncomplete=()=>ok(reads.map(r=>r.result));t.onabort=()=>no(t.error);
                  });
                  return {origins:permissions.origins.sort(),scripts:scripts.length,
                    intent:stored.trackedSiteIntent??[],counts,feeds:stored['podcast-feeds:v1']?.feeds??[]};
                } finally { db.close(); }
              })().then(done,()=>done(null));
            """)
            assert state is not None, "Missing package ledger or access state"
            return state

        def open_panel():
            enabled("//details[@data-longform-activity]/summary[starts-with(normalize-space(),'Audio, podcasts')]").send_keys(Keys.ENTER)
            seen("Podcast feed tracking")

        def decide(allow, label="Allow feed host access"):
            press(label)
            driver.set_context("chrome")
            try:
                WebDriverWait(driver, 5).until(lambda d: d.execute_script("""
                  const id='addon-webext-permissions';
                  const selected=gBrowser.selectedBrowser;
                  const panel=PopupNotifications.panel;
                  const popup=PopupNotifications.getNotification(id,selected);
                  const shown=[...panel.children].filter(e=>e.getAttribute('popupid')===id&&!e.hidden);
                  const row=shown[0];
                  const list=row?.querySelector('#addon-webext-perm-list-required');
                  return Boolean(selected.currentURI.spec===arguments[0] && popup?.browser===selected &&
                    panel.state==='open' && shown.length===1 && row.getAttribute('name')==='OmniScrobbler' &&
                    row.getAttribute('icon')===arguments[0].split('/options.html')[0]+'/icon/32.png' &&
                    list?.textContent.includes('127.0.0.1') &&
                    row.button?.label==='Allow' && row.secondaryButton?.label==='Deny');
                """, target), "Native prompt for the exact installed extension and fixture host")
                selector = ".popup-notification-primary-button" if allow else ".popup-notification-secondary-button"
                button=driver.find_element(By.CSS_SELECTOR,"#addon-webext-permissions-notification "+selector)
                assert button.is_displayed() and button.is_enabled()
                button.send_keys(Keys.SPACE)
                wait.until(lambda d: d.execute_script("return PopupNotifications.panel.state==='closed'"))
            except TimeoutException as error:
                driver.set_context("content")
                denied = "Unable to request feed host access." in driver.find_element(By.TAG_NAME,"body").text
                raise AssertionError(f"No matching native feed permission prompt; app rejected host request: {denied}") from error
            finally:
                driver.set_context("content")

        open_panel()
        field("Podcast feed URL").send_keys(first)
        assert local_state()=={"origins":[],"scripts":0,"intent":[],"counts":[0,0,0,0],"feeds":[]}
        decide(False)
        seen("Podcast feed host access not granted.")
        assert requests==[] and local_state()["origins"]==[]
        press("Add podcast feed")
        if os.environ.get("E2_REPRO_EXPECT_FEED_VIA_DENIED_HOST")=="1":
            seen("First fixture feed · 1 episodes")
            red=local_state()
            assert red["origins"]==[] and len(red["feeds"])==1 and requests==[("/first.xml",False)]
            print("REPRO exact installed Firefox: deliberately denied feed host still fetched and stored on Add")
            raise SystemExit(0)
        seen("Allow this feed host before fetching its episodes.")
        assert requests==[] and local_state()["origins"]==[] and local_state()["feeds"]==[]
        denied_opml=Path(scratch)/"denied.opml"
        denied_opml.write_text(f'<opml version="2.0"><body><outline xmlUrl="{second}"/></body></opml>')
        field("OPML subscription file",displayed=False).send_keys(str(denied_opml))
        seen("1 new · 0 duplicate(s) skipped · 0 malformed skipped")
        press("Import OPML feeds")
        seen("0 podcast feeds imported · 1 need feed host access.")
        assert requests==[] and local_state()["feeds"]==[]
        assert enabled("//button[normalize-space()='Allow previewed feed hosts']")
        press("Clear OPML preview")
        decide(True)
        seen("Podcast feed host access granted.")
        assert local_state()["origins"]==[PATTERN] and requests==[]
        press("Add podcast feed")
        seen("First fixture feed · 1 episodes")
        field("Resume position (seconds)").send_keys("25")
        press("Save resume position")
        seen("Resume 25s · Not finished")
        field("Segment start (seconds)").send_keys("0")
        field("Segment end (seconds)").send_keys("10")
        press("Add listened segment")
        seen("0-10s")
        press("Mark episode finished")
        seen("Resume 25s · Finished (explicit)")
        before=local_state()["feeds"][0]

        original_requests=Counter(path for path,_ in requests)
        assert original_requests=={"/first.xml":1}
        opml=Path(scratch)/"feeds.opml"
        opml.write_text('<opml version="2.0"><head><title>Fixture</title></head><body>'
                        f'<outline xmlUrl="{first}"/><outline xmlUrl="{second}"/>'
                        f'<outline xmlUrl="{second}"/><outline xmlUrl="ftp://invalid.test/"/>'
                        '</body></opml>',encoding="utf-8")
        field("OPML subscription file",displayed=False).send_keys(str(opml))
        seen("1 new · 2 duplicate(s) skipped · 1 malformed skipped")
        assert Counter(path for path,_ in requests)==original_requests
        assert local_state()["feeds"]==[before]
        press("Import OPML feeds")
        seen("1 podcast feed imported.")
        seen("Second fixture feed · 1 episodes")
        assert Counter(path for path,_ in requests)=={"/first.xml":1,"/second.xml":1}
        assert local_state()["feeds"][0]==before

        first_episode_title = "First fixture episode renamed"
        enabled("//strong[normalize-space()='First fixture feed · 1 episodes']/../button"
                "[normalize-space()='Refresh podcast feed']").send_keys(Keys.ENTER)
        seen("Podcast feed refreshed.")
        driver.refresh()
        open_panel()
        Select(field("Podcast episode",tag="select")).select_by_visible_text(
            "First fixture feed · First fixture episode renamed · GUID first-fixture-guid")
        seen("Resume 25s · Finished (explicit)")
        seen("0-10s")
        final=local_state()
        assert final["counts"]==[0,0,0,0] and final["intent"]==[] and final["scripts"]==0
        assert final["origins"]==[PATTERN] and len(final["feeds"])==2
        assert final["feeds"][0]["id"]==before["id"]
        episode=final["feeds"][0]["episodes"][0]
        assert episode["guid"]=="first-fixture-guid" and episode["title"]==first_episode_title
        assert episode["positionSeconds"]==25 and episode["finished"] is True
        assert episode["segments"]==[{"start":0,"end":10}]
        assert Counter(path for path,_ in requests)=={"/first.xml":2,"/second.xml":1}
        assert not any(secret for _,secret in requests), "A fixture request carried credentials"
        def add_segment(start, end):
            for label, value in (("Segment start (seconds)", start), ("Segment end (seconds)", end)):
                control=field(label)
                control.clear()
                control.send_keys(str(value))
            press("Add listened segment")
            seen(f"{start}-{end}s")

        def edit_segment(start, end, new_start, new_end):
            button=enabled(f"//button[@aria-label='Edit segment {start}-{end}s']")
            button.send_keys(Keys.ENTER)
            for label, value in (("Edit segment start (seconds)", new_start), ("Edit segment end (seconds)", new_end)):
                control=field(label)
                control.clear()
                control.send_keys(str(value))

        def delete_segment(start, end):
            enabled(f"//button[@aria-label='Delete segment {start}-{end}s']").send_keys(Keys.ENTER)

        def episode_segments():
            return local_state()["feeds"][0]["episodes"][0]["segments"]

        add_segment(30,40)
        add_segment(60,70)
        original_tab=driver.current_window_handle
        driver.switch_to.new_window("tab")
        second_tab=driver.current_window_handle
        driver.get(target)
        open_panel()
        seen("0-10s")
        driver.switch_to.window(original_tab)
        edit_segment(30,40,31,42)
        driver.switch_to.window(second_tab)
        delete_segment(0,10)
        wait.until(lambda _: episode_segments()==[{"start":30,"end":40},{"start":60,"end":70}])
        driver.switch_to.window(original_tab)
        wait.until(lambda d: "0-10s" not in d.find_element(By.TAG_NAME,"body").text)
        press("Save segment edit")
        seen("Listened segment updated.")
        assert episode_segments()==[{"start":31,"end":42},{"start":60,"end":70}], (
            "Editing an unchanged segment targeted a different range after an earlier row disappeared",
            episode_segments())

        edit_segment(31,42,33,44)
        driver.switch_to.window(second_tab)
        seen("31-42s")
        delete_segment(31,42)
        add_segment(50,55)
        remaining=[{"start":50,"end":55},{"start":60,"end":70}]
        wait.until(lambda _: episode_segments()==remaining)
        driver.switch_to.window(original_tab)
        seen("50-55s")
        assert field("Edit segment start (seconds)").get_attribute("value")=="33"
        assert field("Edit segment end (seconds)").get_attribute("value")=="44"
        press("Save segment edit")
        seen("That listened segment changed. Cancel this edit and select it again.")
        assert episode_segments()==remaining
        assert field("Edit segment start (seconds)").get_attribute("value")=="33"
        press("Cancel segment edit")
        edit_segment(50,55,51,56)
        press("Save segment edit")
        seen("51-56s")
        delete_segment(60,70)
        wait.until(lambda _: episode_segments()==[{"start":51,"end":56}])
        driver.refresh()
        open_panel()
        seen("51-56s")
        seen("Resume 25s · Finished (explicit)")
        persisted=local_state()
        assert persisted["counts"]==[0,0,0,0] and persisted["intent"]==[] and persisted["scripts"]==0
        assert persisted["origins"]==[PATTERN] and persisted["feeds"][1]==final["feeds"][1]
        assert Counter(path for path,_ in requests)=={"/first.xml":2,"/second.xml":1}
        # A real response admitted before revocation cannot commit after it waits
        # for another extension page's podcast write lock.
        driver.switch_to.window(second_tab)
        driver.execute_script("""
          void navigator.locks.request('omni:storage:podcast-feeds:v1',()=>new Promise(resolve=>{
            window.releasePodcastFixtureLock=resolve;
          }));
        """)
        wait.until(lambda d: d.execute_script("return typeof window.releasePodcastFixtureLock === 'function'"))
        driver.switch_to.window(original_tab)
        first_episode_title="Not saved after revoke"
        enabled("//strong[normalize-space()='First fixture feed · 1 episodes']/../button"
                "[normalize-space()='Refresh podcast feed']").send_keys(Keys.ENTER)
        wait.until(lambda _: Counter(path for path,_ in requests)=={"/first.xml":3,"/second.xml":1})
        driver.switch_to.window(second_tab)
        assert driver.execute_async_script("""
          const done=arguments[arguments.length-1];
          browser.permissions.remove({origins:[arguments[0]]}).then(done,()=>done(false));
        """,PATTERN)
        driver.execute_script("window.releasePodcastFixtureLock();")
        driver.switch_to.window(original_tab)
        seen("Allow this feed host before fetching its episodes.")
        revoked=local_state()
        assert revoked["origins"]==[] and revoked["feeds"]==persisted["feeds"]
        driver.refresh()
        open_panel()
        seen("First fixture episode renamed")
        enabled("//strong[normalize-space()='First fixture feed · 1 episodes']/../button"
                "[normalize-space()='Refresh podcast feed']").send_keys(Keys.ENTER)
        seen("Allow this feed host before fetching its episodes.")
        assert Counter(path for path,_ in requests)=={"/first.xml":3,"/second.xml":1}
        third=Path(scratch)/"third.opml"
        third.write_text(f'<opml version="2.0"><body><outline xmlUrl="{origin}/third.xml"/></body></opml>')
        field("OPML subscription file",displayed=False).send_keys(str(third))
        seen("1 new · 0 duplicate(s) skipped · 0 malformed skipped")
        press("Import OPML feeds")
        seen("0 podcast feeds imported · 1 need feed host access.")
        assert Counter(path for path,_ in requests)=={"/first.xml":3,"/second.xml":1}
        decide(True,"Allow previewed feed hosts")
        seen("Podcast feed host access granted.")
        assert Counter(path for path,_ in requests)=={"/first.xml":3,"/second.xml":1}
        press("Import OPML feeds")
        seen("Third fixture feed · 1 episodes")
        seen("1 podcast feed imported.")
        assert Counter(path for path,_ in requests)=={"/first.xml":3,"/second.xml":1,"/third.xml":1}
        finish=local_state()
        assert finish["feeds"][:2]==persisted["feeds"] and finish["origins"]==[PATTERN]
        assert finish["counts"]==[0,0,0,0] and finish["intent"]==[]
        assert finish["scripts"]==0 and not any(secret for _,secret in requests)

        print("PASS exact installed Firefox podcast segment edit: rearranged range keeps identity, "
              "removed target refuses stale draft, explicit fresh edit/delete survives reload")
        verify_served_package(driver,STAMP["files"])
        assert verify_archive(ARCHIVE,STAMP,PACKAGE["sha"])==PACKAGE
        with Path(os.environ["E2_FIREFOX_RELEASE_REPORT"]).open("x") as report:
            json.dump({"schema":1,"status":"PASS","scope":"exact-firefox-zip-synthetic-loopback-rss-opml",
                **PACKAGE,"browserVersion":driver.capabilities["browserVersion"],
                "nativeDeny":True,"nativeAllow":True,"exactFeedHost":True,"previewRequests":0,
                "importRequests":1,"refreshPreservedProgress":True,"credentialRequests":0,
                "trackedSegmentMovedIndex":True,"staleSegmentEditRejected":True,"freshEditAndDeletePersisted":True,
                "deniedAddAndOpmlMadeNoRequests":True,"revokedInFlightRefreshDiscarded":True,
                "revocationPersistedAfterReload":True,"opmlRegrantReadOnlyUntilImport":True,
                "trackingScripts":0,"historyRows":0,"queueRows":0,"deliveryReceipts":0},report,indent=2)
            report.write("\n")
        print("PASS exact installed Firefox podcast/OPML: native Deny/Allow, preview did not fetch, "
              "one confirmed import, refresh/reload preserved GUID/progress, no credentials or tracking")
    server.shutdown()
