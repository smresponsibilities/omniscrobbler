"""Exact installed Firefox: data consent and host permission are separate from encrypted transfer."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
from threading import Thread

from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service
from selenium.webdriver.support.ui import Select, WebDriverWait

from firefox_package_proof import ADDON_ID, verify_archive, verify_served_package

ARCHIVE = Path(os.environ["E2_FIREFOX_RELEASE_ARCHIVE"]).resolve(strict=True)
STAMP = json.loads(Path(os.environ["E2_BUILD_STAMP"]).read_text())
PROOF = verify_archive(ARCHIVE, STAMP, os.environ["E2_RELEASE_SOURCE_SHA"])
HOST = "sync-consent.omni.invalid"
ENDPOINT = f"https://{HOST}/fixture"
PATTERN = f"https://{HOST}/*"
CATEGORIES = ["authenticationInfo", "browsingActivity", "websiteActivity", "websiteContent"]
requests = []


class ClosedProxy(BaseHTTPRequestHandler):
    # Never forward anything or terminate TLS. No provider, DNS, data or real credentials leave
    # this profile. CONNECT is evidence of an attempt, not successful remote retrieval or upload.
    def do_CONNECT(self):
        if self.path == HOST + ":443":
            requests.append("fixture-connect")
        self.send_error(403)

    def log_message(self, *_):
        pass


opts = Options()
opts.binary_location = os.environ["FIREFOX_BINARY"]
opts.add_argument("-headless")
opts.set_preference("network.proxy.type", 1)
opts.set_preference("network.proxy.no_proxies_on", "")
opts.set_preference("network.proxy.failover_direct", False)
opts.set_preference("network.trr.mode", 5)
opts.set_preference("network.dns.disablePrefetch", True)

with ThreadingHTTPServer(("127.0.0.1", 0), ClosedProxy) as proxy:
    Thread(target=proxy.serve_forever, daemon=True).start()
    for scheme in ("http", "ssl"):
        opts.set_preference(f"network.proxy.{scheme}", "127.0.0.1")
        opts.set_preference(f"network.proxy.{scheme}_port", proxy.server_port)
    with webdriver.Firefox(options=opts, service=Service(
        executable_path=os.environ["GECKODRIVER"], service_args=["--allow-system-access"],
    )) as driver:
        wait = WebDriverWait(driver, 10)
        version = driver.capabilities["browserVersion"]
        assert version == os.environ["E2_EXPECTED_FIREFOX_VERSION"]
        assert driver.install_addon(str(ARCHIVE), temporary=True) == ADDON_ID
        before = set(driver.window_handles)
        driver.set_context("chrome")
        try:
            target = driver.execute_script("""
              const {ExtensionParent}=ChromeUtils.importESModule('resource://gre/modules/ExtensionParent.sys.mjs');
              const addon=ExtensionParent.GlobalManager.getExtension(arguments[0]);
              if(!addon?.temporarilyInstalled)throw new Error('Disposable installation required');
              const target=new URL('options.html#preferences',addon.baseURI.spec).href;
              gBrowser.selectedTab=gBrowser.addTab(target,{
                triggeringPrincipal:Services.scriptSecurityManager.getSystemPrincipal()});
              return target;
            """, ADDON_ID)
        finally:
            driver.set_context("content")
        driver.switch_to.window(wait.until(lambda d: next(iter(set(d.window_handles)-before), False)))
        wait.until(lambda d: d.current_url == target)
        verify_served_package(driver, STAMP["files"])

        def visible(xpath):
            return wait.until(lambda d: next((e for e in d.find_elements(By.XPATH, xpath)
                                              if e.is_displayed()), False))

        visible("//summary[normalize-space()='Encrypted history sync']").send_keys(Keys.ENTER)
        panel = "//section[.//h2[normalize-space()='Encrypted history sync (preview)']]"

        def control(label):
            return visible(panel + "//button[normalize-space()=" + json.dumps(label) + "]")

        def fill(caption, value):
            field = visible(panel + "//label[contains(normalize-space()," + json.dumps(caption) + ")]/input")
            field.send_keys(Keys.CONTROL + "a")
            field.send_keys(value)

        def draft():
            fill("HTTPS object URL", ENDPOINT)
            fill("Authorization (Bearer required for Gist)", "Bearer fixture-sync-token-only")
            fill("Passphrase", "disposable fixture passphrase")

        def grants():
            return driver.execute_async_script("""
              const done=arguments[arguments.length-1];
              browser.permissions.getAll().then(v=>done({
                data:(v.data_collection??[]).sort(), origin:v.origins?.includes(arguments[0])??false,
              }),()=>done(null));
            """, PATTERN)

        def decide(allow):
            driver.set_context("chrome")
            try:
                def owned_prompt(_):
                    return driver.execute_script("""
                      const selected=gBrowser.selectedBrowser,id='addon-webext-permissions';
                      const prompt=PopupNotifications.getNotification(id,selected);
                      const panel=PopupNotifications.panel;
                      const entries=[...panel.children].filter(n=>n.getAttribute('popupid')===id&&!n.hidden);
                      const entry=entries[0];
                      return Boolean(prompt&&prompt.browser===selected&&panel.state==='open'&&
                        entries.length===1&&selected.currentURI.spec===arguments[0]&&
                        entry.button?.label==='Allow'&&entry.secondaryButton?.label==='Deny'&&
                        entry.getAttribute('name')==='OmniScrobbler'&&
                        entry.getAttribute('icon')===arguments[0].replace('/options.html#preferences','/icon/32.png'));
                    """, target)
                wait.until(owned_prompt, "Expected one owned Firefox extension permission prompt")
                selector = (".popup-notification-primary-button" if allow
                            else ".popup-notification-secondary-button")
                driver.find_element(By.CSS_SELECTOR,
                    "#addon-webext-permissions-notification " + selector).send_keys(Keys.SPACE)
                wait.until(lambda d: d.execute_script("return PopupNotifications.panel.state==='closed';"))
            finally:
                driver.set_context("content")

        def note(role, text):
            return visible(panel + "//*[@role=" + json.dumps(role) + "][contains(normalize-space()," +
                           json.dumps(text) + ")]")

        empty = {"data": [], "origin": False}
        allow_data = "Allow encrypted history data"
        synchronize = "Synchronize encrypted history"
        draft()
        assert grants() == empty and not requests
        assert not control(synchronize).is_enabled()

        control(allow_data).send_keys(Keys.ENTER)
        decide(False)
        note("alert", "Encrypted history data access was not allowed.")
        assert grants() == empty and not control(synchronize).is_enabled() and not requests

        control(allow_data).send_keys(Keys.ENTER)
        decide(True)
        wait.until(lambda _: grants() == {"data": CATEGORIES, "origin": False})
        wait.until(lambda _: control(synchronize).is_enabled())
        assert not requests, "Data consent alone attempted transfer"

        control(synchronize).send_keys(Keys.ENTER)
        decide(False)
        note("alert", "host permission")
        assert grants() == {"data": CATEGORIES, "origin": False} and not requests

        draft()
        control(synchronize).send_keys(Keys.ENTER)
        decide(True)
        note("alert", "remote read or authentication")
        assert grants() == {"data": CATEGORIES, "origin": True} and requests
        allowed_attempts = len(requests)

        # Revoke the real native data permission while retaining the actual storage host grant.
        # This browser event must disarm sync on the same page without disturbing existing access.
        assert driver.execute_async_script("""
          const done=arguments[arguments.length-1];
          browser.permissions.remove({data_collection:arguments[0]}).then(done,()=>done(false));
        """, CATEGORIES)
        wait.until(lambda _: grants() == {"data": [], "origin": True})
        draft()
        wait.until(lambda _: not control(synchronize).is_enabled())
        assert len(requests) == allowed_attempts
        control(allow_data).send_keys(Keys.ENTER)
        decide(False)
        note("alert", "Encrypted history data access was not allowed.")
        assert not control(synchronize).is_enabled() and len(requests) == allowed_attempts

        # The read-only import must not ask for history grants. Do not actually contact Gist.
        storage = Select(visible(panel + "//select"))
        storage.select_by_value("gist")
        control(allow_data).send_keys(Keys.ENTER)
        decide(True)
        wait.until(lambda _: grants() == {"data": ["authenticationInfo"], "origin": True})
        assert len(requests) == allowed_attempts
        storage.select_by_value("webdav")
        draft()
        wait.until(lambda _: not control(synchronize).is_enabled())
        assert len(requests) == allowed_attempts, "A Gist credential grant permitted a history transfer"

        print(f"PASS installed Firefox {version} encrypted-sync-consent: native Deny and Allow; "
              "consent alone sends nothing; separate host Deny/Allow; revoke blocks retained host; read-only Gist requests credentials only")
        report = os.environ.get("E2_FIREFOX_RELEASE_REPORT")
        if report:
            with Path(report).open("x") as file:
                json.dump({**PROOF, "browser": version, "nativeDataDeny": "PASS", "nativeDataAllow": "PASS",
                           "nativeHostDeny": "PASS", "nativeHostAllow": "PASS", "revokeWithHost": "PASS",
                           "gistCredentialOnly": "PASS", "isolatedConnectAttempts": len(requests), "forwardedRequests": 0}, file)
                file.write("\n")
