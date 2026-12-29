"""Exact installed Firefox: webhook setup consent and isolated one-off loopback requests."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
from threading import Thread
from uuid import UUID

from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service
from selenium.webdriver.support.ui import WebDriverWait

from firefox_package_proof import ADDON_ID, verify_archive, verify_served_package

ARCHIVE = Path(os.environ["E2_FIREFOX_RELEASE_ARCHIVE"]).resolve(strict=True)
STAMP = json.loads(Path(os.environ["E2_BUILD_STAMP"]).read_text())
PROOF = verify_archive(ARCHIVE, STAMP, os.environ["E2_RELEASE_SOURCE_SHA"])
CATEGORIES = sorted(["authenticationInfo", "browsingActivity", "websiteActivity", "websiteContent"])
DENIED = "Data transmission not allowed."
LOCAL = "Local endpoint requires explicit local-network opt-in."
requests = []
posts = []


class Receiver(BaseHTTPRequestHandler):
    def cors(self):
        origin = self.headers.get("Origin", "")
        assert origin.startswith("moz-extension://")
        self.send_header("Access-Control-Allow-Origin", origin)
        self.send_header("Access-Control-Allow-Methods", "POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "content-type,idempotency-key,x-omni-fixture")
        self.send_header("Vary", "Origin")

    def do_OPTIONS(self):
        requests.append(("OPTIONS", self.path))
        self.send_response(204)
        self.cors()
        self.end_headers()

    def do_POST(self):
        requests.append(("POST", self.path))
        size = int(self.headers["Content-Length"])
        assert 0 < size <= 1024
        body = json.loads(self.rfile.read(size))
        posts.append((self.path, body, self.headers.get("Idempotency-Key"),
                      self.headers.get("X-Omni-Fixture"), self.headers.get("Cookie"),
                      self.headers.get("Authorization")))
        self.send_response({"/reject": 503, "/redirect": 307}.get(self.path, 204))
        if self.path == "/redirect":
            self.send_header("Location", "/must-not-follow")
        self.send_header("Content-Length", "0")
        self.cors()
        self.end_headers()

    def log_message(self, *_):
        pass


opts = Options()
opts.binary_location = os.environ["FIREFOX_BINARY"]
opts.add_argument("-headless")
opts.set_preference("network.proxy.type", 1)
opts.set_preference("network.proxy.no_proxies_on", "127.0.0.1")
for scheme in ("http", "ssl"):
    opts.set_preference(f"network.proxy.{scheme}", "127.0.0.1")
    opts.set_preference(f"network.proxy.{scheme}_port", 1)

with ThreadingHTTPServer(("127.0.0.1", 0), Receiver) as receiver:
    Thread(target=receiver.serve_forever, daemon=True).start()
    root = f"http://127.0.0.1:{receiver.server_port}"
    with webdriver.Firefox(options=opts, service=Service(
        executable_path=os.environ["GECKODRIVER"], service_args=["--allow-system-access"],
    )) as driver:
        version = driver.capabilities["browserVersion"]
        assert version == os.environ["E2_EXPECTED_FIREFOX_VERSION"]
        assert driver.install_addon(str(ARCHIVE), temporary=True) == ADDON_ID
        wait = WebDriverWait(driver, 12)
        before = set(driver.window_handles)
        driver.set_context("chrome")
        try:
            target = driver.execute_script("""
              const {ExtensionParent}=ChromeUtils.importESModule('resource://gre/modules/ExtensionParent.sys.mjs');
              const addon=ExtensionParent.GlobalManager.getExtension(arguments[0]);
              if(!addon?.temporarilyInstalled)throw new Error('Disposable installation required');
              const target=new URL('options.html#accounts',addon.baseURI.spec).href;
              gBrowser.selectedTab=gBrowser.addTab(target,{
                triggeringPrincipal:Services.scriptSecurityManager.getSystemPrincipal()});
              return target;
            """, ADDON_ID)
        finally:
            driver.set_context("content")
        driver.switch_to.window(wait.until(lambda d: next(iter(set(d.window_handles)-before),False)))
        wait.until(lambda d: d.current_url == target)
        verify_served_package(driver, STAMP["files"])

        def visible(xpath):
            return wait.until(lambda d: next((e for e in d.find_elements(By.XPATH, xpath)
                                              if e.is_displayed() and e.is_enabled()), False))

        # Restrict every action to the installed Accounts panel's exact local Webhook form.
        card = "//li[.//span[contains(concat(' ',normalize-space(@class),' '),' name ') and normalize-space()='Webhook']]"

        def button(caption):
            return visible(card + "//button[normalize-space()=" + json.dumps(caption) + "]")

        def say(caption):
            return visible(card + "//*[@role='status'][contains(normalize-space()," + json.dumps(caption) + ")]")

        def fill(label, text):
            entry = visible(card + "//label[contains(normalize-space()," + json.dumps(label) + ")]/input")
            entry.send_keys(Keys.CONTROL + "a")
            entry.send_keys(text)

        def read_state():
            return driver.execute_async_script("""
              const done=arguments[arguments.length-1];
              (async()=>{
                const [local, permissions, scripts]=await Promise.all([
                  browser.storage.local.get('backends:webhook'), browser.permissions.getAll(),
                  browser.scripting.getRegisteredContentScripts()]);
                const db=await new Promise((resolve,reject)=>{
                  const r=indexedDB.open('omniscrobbler-ledger');
                  r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);
                });
                try {
                  const counts=await new Promise((resolve,reject)=>{
                    const names=['events','sessions','queue','receipts'],tx=db.transaction(names);
                    const reads=names.map(name=>tx.objectStore(name).count());
                    tx.oncomplete=()=>resolve(reads.map(r=>r.result));tx.onabort=()=>reject(tx.error);
                  });
                  return {cfg:local['backends:webhook']??null,
                    consent:(permissions.data_collection??[]).sort(),
                    origins:permissions.origins, scripts:scripts.length, counts};
                } finally {db.close()}
              })().then(done,()=>done(null));
            """)

        def native_prompt():
            return driver.execute_script("""
              const base=arguments[0].replace('/options.html#accounts','');
              const selected=gBrowser.selectedBrowser;
              const id='addon-webext-permissions';
              const prompt=PopupNotifications.getNotification(id,selected);
              const panel=PopupNotifications.panel;
              const entries=[...panel.children].filter(node=>node.getAttribute('popupid')===id&&!node.hidden);
              const entry=entries[0];
              return Boolean(prompt&&prompt.browser===selected&&panel.state==='open'&&entries.length===1&&
                selected.currentURI.spec===arguments[0]&&entry.button?.label==='Allow'&&
                entry.secondaryButton?.label==='Deny'&&entry.getAttribute('name')==='OmniScrobbler'&&
                entry.getAttribute('icon')===base+'/icon/32.png');
            """, target)

        def decide(allow):
            driver.set_context("chrome")
            try:
                wait.until(lambda _: native_prompt(), "Expected owned Firefox data consent prompt")
                class_name = ".popup-notification-primary-button" if allow else ".popup-notification-secondary-button"
                control = wait.until(lambda d: next((node for node in d.find_elements(By.CSS_SELECTOR,
                    "#addon-webext-permissions-notification " + class_name)
                    if node.is_displayed() and node.is_enabled()),False))
                control.send_keys(Keys.SPACE)
                wait.until(lambda d: d.execute_script("return PopupNotifications.panel.state==='closed';"))
            finally:
                driver.set_context("content")
            wait.until(lambda _: read_state()["consent"] == (CATEGORIES if allow else []))

        def reject_invalid(action, message):
            button(action).send_keys(Keys.ENTER)
            def check(d):
                d.set_context("chrome")
                try:
                    assert not native_prompt(), f"Invalid Webhook draft prompted for browser data access before validation: {action}"
                finally:
                    d.set_context("content")
                return any(e.is_displayed() for e in d.find_elements(By.XPATH,
                    card + "//*[@role='status'][normalize-space()=" + json.dumps(message) + "]"))
            wait.until(check, "Invalid Webhook must report a validation error before asking consent")
            assert read_state() == empty and not requests

        empty = {"cfg":None, "consent":[], "origins":[], "scripts":0, "counts":[0,0,0,0]}
        button("Connect").send_keys(Keys.ENTER)
        fill("Webhook URL", root + "/ok")
        assert read_state() == empty
        reject_invalid("Test webhook", LOCAL)
        reject_invalid("Save Webhook", LOCAL)

        local_option = card + "//label[contains(normalize-space(),'Allow local-network endpoint')]/input"
        visible(local_option).send_keys(Keys.SPACE)
        fill("Optional headers", '{"Bad header":"test-only"}')
        reject_invalid("Test webhook", "Invalid webhook headers.")
        fill("Optional headers", '{"X-Omni-Fixture":"test-only"}')
        button("Test webhook").send_keys(Keys.ENTER)
        decide(allow=False)
        say(DENIED)
        assert read_state() == empty and not requests

        button("Test webhook").send_keys(Keys.ENTER)
        decide(allow=True)
        say("204 OK")
        assert read_state() == {**empty, "consent":CATEGORIES}
        assert len(posts) == 1, "Explicit test must issue one POST and must not queue"
        assert posts[0][0] == "/ok"

        fill("Webhook URL", root + "/reject")
        button("Test webhook").send_keys(Keys.ENTER)
        say("HTTP 503")
        assert [post[0] for post in posts] == ["/ok", "/reject"], "HTTP error must not replay the POST"
        fill("Webhook URL", root + "/redirect")
        button("Test webhook").send_keys(Keys.ENTER)
        wait.until(lambda _: button("Test webhook").is_enabled())
        assert [post[0] for post in posts] == ["/ok", "/reject", "/redirect"], "Redirect must never be followed"
        assert read_state() == {**empty, "consent":CATEGORIES}
        assert not any(path == "/must-not-follow" for _, path in requests)
        after_tests = list(requests)

        fill("Webhook URL", root + "/ok")
        button("Save Webhook").send_keys(Keys.ENTER)
        button("Disconnect")
        cfg = {"url":root+"/ok","allowLocalNetwork":True,"headers":{"X-Omni-Fixture":"test-only"}}
        assert read_state() == {**empty, "consent":CATEGORIES, "cfg":cfg}
        assert requests == after_tests, "Save must not send"

        # Revoke using the real browser permission API, not a fabricated profile or storage bit.
        assert driver.execute_async_script("""
          const done=arguments[arguments.length-1];
          browser.permissions.remove({data_collection:arguments[0]}).then(done,()=>done(false));
        """, CATEGORIES)
        wait.until(lambda _: read_state() == {**empty,"cfg":cfg})
        visible(card + "//p[normalize-space()='Data transmission paused.']")
        button("Edit").send_keys(Keys.ENTER)
        button("Test webhook").send_keys(Keys.ENTER)
        decide(allow=False)
        say(DENIED)
        assert read_state() == {**empty,"cfg":cfg} and requests == after_tests
        button("Disconnect").send_keys(Keys.ENTER)
        button("Connect")
        assert read_state() == empty and requests == after_tests
        assert not driver.find_elements(By.XPATH,card + "//form//input[@type='url']")
        button("Connect").send_keys(Keys.ENTER)
        assert visible(card+"//form//input[@type='url']").get_attribute("value") == ""
        assert visible(card+"//form//input[@type='text']").get_attribute("value") == ""
        assert not visible(local_option).is_selected()
        assert read_state() == empty and requests == after_tests

        keys = []
        for path, body, key, fixture_header, cookie, auth in posts:
            assert list(sorted(body)) == ["event","sentAt","source"]
            assert body["event"] == "omniscrobbler.test" and body["source"] == "omniscrobbler"
            assert body["sentAt"].endswith("Z") and UUID(key).version == 4
            assert fixture_header == "test-only" and cookie is None and auth is None
            keys.append(key)
        assert len(set(keys)) == 3
        verify_served_package(driver, STAMP["files"])
        assert verify_archive(ARCHIVE, STAMP, PROOF["sha"]) == PROOF
        result = {"schema":1,"status":"PASS","scope":"exact-firefox-zip-webhook-loopback-only",
                  **PROOF,"browserVersion":version,"invalidEndpointNoConsent":True,
                  "invalidHeadersNoConsent":True,"nativeDenyZeroRequests":True,
                  "nativeAllow":True,"explicitLoopbackPosts":3,
                  "httpFailureNoReplay":True,"redirectNotFollowed":True,"saveAndDisconnectNoRequests":True,
                  "disconnectClosedAndClearedEditor":True,
                  "consentRevokedViaBrowserApi":True,"postRevocationDenyZeroRequests":True,
                  "syntheticPayloadOnly":True,"captureRows":0,"queueRows":0,"deliveryReceipts":0}
        with Path(os.environ["E2_FIREFOX_RELEASE_REPORT"]).open("x") as out:
            json.dump(result,out,indent=2)
            out.write("\n")
        print(json.dumps(result,sort_keys=True))
