"""Verify actual packaged popup metadata lookup through a never-forwarding proxy."""
import atexit
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import os
from threading import Event, Thread
from time import monotonic

from selenium.common.exceptions import TimeoutException
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.support.ui import Select, WebDriverWait

FIRST = "api.trakt.tv:443"
SECOND = "api.simkl.com:443"
ORIGIN = "https://fixture-policy.invalid"
TITLE = "Synthetic pending catalog fixture"
HOSTS = []
FIRST_HELD_AT = []
RELEASE_FIRST = Event()
CATALOG_GRANTS = {
    "origins": ["https://api.trakt.tv/*", "https://api.simkl.com/*"],
    "data_collection": ["authenticationInfo", "websiteActivity", "websiteContent"],
}
READBACK_STATES = {"pending-hosts", "pending-data", "pending-both", "pending-combined"}


def configure_proxy(options, direct_hosts=""):
    class ClosedProxy(BaseHTTPRequestHandler):
        def do_CONNECT(self):
            if self.path in (FIRST, SECOND):
                HOSTS.append(self.path)
            if self.path == FIRST and not RELEASE_FIRST.is_set():
                FIRST_HELD_AT.append(monotonic())
                RELEASE_FIRST.wait(20)
            # No TLS termination, request body reading, forwarding, or outbound socket.
            self.send_error(403)

        def do_GET(self):
            self.send_error(403)

        def log_message(self, *_):
            pass

    proxy = ThreadingHTTPServer(("127.0.0.1", 0), ClosedProxy)
    Thread(target=proxy.serve_forever, daemon=True).start()
    atexit.register(proxy.server_close)
    options.set_preference("network.proxy.type", 1)
    options.set_preference("network.proxy.no_proxies_on", direct_hosts)
    options.set_preference("network.proxy.failover_direct", False)
    options.set_preference("network.trr.mode", 5)
    options.set_preference("network.dns.disablePrefetch", True)
    for scheme in ("http", "ssl"):
        options.set_preference(f"network.proxy.{scheme}", "127.0.0.1")
        options.set_preference(f"network.proxy.{scheme}_port", proxy.server_port)


def closed_proxy_accounts(driver, addon):
    driver.set_context("chrome")
    try:
        seeded = driver.execute_async_script("""
          const done=arguments[arguments.length-1], [id,grants]=arguments;
          (async()=>{
            const {ExtensionPermissions}=ChromeUtils.importESModule('resource://gre/modules/ExtensionPermissions.sys.mjs');
            const {ExtensionParent}=ChromeUtils.importESModule('resource://gre/modules/ExtensionParent.sys.mjs');
            const e=ExtensionParent.GlobalManager.getExtension(id);
            if(!e?.temporarilyInstalled) return 'not-a-temporary-install';
            await ExtensionPermissions.add(id,{permissions:[],...grants},e);
            return 'ok';
          })().then(done,()=>done('grant-rejected'));
        """, addon, CATALOG_GRANTS)
    finally:
        driver.set_context("content")
    if seeded != "ok":
        stage = seeded if seeded in ("not-a-temporary-install", "grant-rejected") else "unexpected-result"
        raise AssertionError(f"Closed-proxy temporary grant failed: {stage}")

    pending = None

    def seed_when_visible(d):
        nonlocal pending
        outcome = d.execute_async_script("""
          const done=arguments[arguments.length-1], [id,grants]=arguments;
          (async()=>{
            if (typeof browser === 'undefined' || browser.runtime?.id !== id) return 'wrong-extension-context';
            try {
              const granted = await browser.permissions.contains(grants);
              if (typeof granted !== 'boolean') return 'readback-rejected';
              if (!granted) {
                const [hosts, data] = await Promise.all([
                  browser.permissions.contains({origins:grants.origins}),
                  browser.permissions.contains({data_collection:grants.data_collection}),
                ]);
                if (typeof hosts !== 'boolean' || typeof data !== 'boolean') return 'readback-rejected';
                if (!hosts && !data) return 'pending-both';
                if (!hosts) return 'pending-hosts';
                if (!data) return 'pending-data';
                return 'pending-combined';
              }
            } catch {
              return 'readback-rejected';
            }
            const now=Date.now();
            try {
              await browser.storage.local.set({
                'backends:trakt':{accessToken:'closed-proxy-fixture-not-a-token',accountId:'test-first',
                  expiresAt:now+3600000},
                'backends:simkl':{accessToken:'closed-proxy-fixture-not-a-token',accountId:'test-second',
                  expiresAt:now+3600000},
              });
            } catch {
              return 'storage-rejected';
            }
            return 'ok';
          })().then(done,()=>done('unexpected-result'));
        """, addon, CATALOG_GRANTS)
        if outcome == "ok":
            return True
        if isinstance(outcome, str) and outcome in READBACK_STATES:
            pending = outcome
            return False
        stage = outcome if outcome in ("wrong-extension-context", "readback-rejected", "storage-rejected") else "unexpected-result"
        raise AssertionError(f"Closed-proxy fixture setup failed: {stage}")

    # Grant once. Read back until both granted scopes are visible to the installed
    # page; do not retry a native error or write accounts before combined consent.
    try:
        WebDriverWait(driver, 2, poll_frequency=0.1).until(seed_when_visible)
    except TimeoutException:
        if pending is None:
            raise
        raise AssertionError(f"Closed-proxy granted scope was not visible: {pending}") from None
    if pending is not None:
        print(f"Closed-proxy fixture readback recovered: {pending}")


def run(driver, wait, navigate, addon):
    navigate("/options.html#history")
    closed_proxy_accounts(driver, addon)
    assert driver.execute_async_script("""
      const done=arguments[arguments.length-1], [title,origin]=arguments[0], now=Date.now();
      (async()=>{
        return await new Promise((ok,no)=>{

          const open=indexedDB.open('omniscrobbler-ledger');
          open.onerror=()=>no(open.error);
          open.onsuccess=()=>{
            const db=open.result, tx=db.transaction(['events','meta'],'readwrite');
            const meta=tx.objectStore('meta'), marker=meta.get('migrationVersion');
            marker.onsuccess=()=>{
              if(marker.result?.value!==1)return tx.abort();
              tx.objectStore('events').add({id:'closed-proxy-fixture',createdAt:now,attempts:0,
                status:'needs-confirmation',delivered:{},lastError:'ambiguous-id',
                state:{connectorId:'fixture-video',kind:'movie',rawTitle:title,url:origin+'/fixture',
                  progress:1,paused:false,capturedAt:now}});
            };
            tx.onabort=()=>{db.close();no(tx.error);};
            tx.oncomplete=()=>{db.close();ok(true);};
          };
        });
      })().then(done,()=>done(false));
    """, [TITLE, ORIGIN]) is True

    navigate("/options.html#sites")
    sites = driver.current_window_handle
    panel = "//details[summary[normalize-space()='Site-specific tracking and routing']]"
    wait.until(lambda d: d.find_element(By.XPATH, panel + "/summary")).send_keys(Keys.ENTER)
    driver.find_element(By.XPATH, panel + "//input[@type='url']").send_keys(ORIGIN)
    Select(driver.find_element(By.XPATH, panel + "//select")).select_by_value("local")
    wait.until(lambda d: d.find_element(
        By.XPATH, panel + "//button[normalize-space()='Save site policy']").is_enabled())
    navigate("/popup.html")
    popup = driver.current_window_handle
    assert sites != popup

    def start_search():
        field = wait.until(lambda d: d.find_element(By.CSS_SELECTOR, "input[aria-label^='Search corrected title']"))
        field.send_keys(Keys.CONTROL, "a")
        field.send_keys("Synthetic lookup title")
        wait.until(lambda d: next((e for e in d.find_elements(
            By.XPATH, "//button[normalize-space()='Search']") if e.is_enabled()), False)).send_keys(Keys.ENTER)

    def wait_finished():
        wait.until(lambda d: "No matches found." in d.find_element(By.TAG_NAME, "body").text)

    start_search()
    wait.until(lambda d: FIRST in HOSTS, "positive first metadata CONNECT must reach closed proxy")
    assert SECOND not in HOSTS
    driver.switch_to.window(sites)
    driver.find_element(By.XPATH, panel + "//button[normalize-space()='Save site policy']").send_keys(Keys.ENTER)
    wait.until(lambda d: "Saved for future capture" in d.find_element(By.XPATH, panel).text)
    try:
        assert driver.execute_async_script("""
          const done=arguments[arguments.length-1], origin=arguments[0];
          browser.storage.local.get('site-policy:v1').then(r=>done(
            r['site-policy:v1'].some(p=>p.origin===origin && p.destinations?.length===0)));
        """, ORIGIN) is True
        # Both adapters have 15s deadlines. This is a race only if the first
        # request was still in flight when the native Sites action committed.
        assert FIRST_HELD_AT and monotonic() - FIRST_HELD_AT[0] < 10, (
            "Fixture could not save routing while first request remained in flight",
            monotonic() - FIRST_HELD_AT[0] if FIRST_HELD_AT else None,
        )
        assert SECOND not in HOSTS, "The fallback started before the test changed routing"
    finally:
        RELEASE_FIRST.set()
    driver.switch_to.window(popup)
    wait_finished()
    if os.environ.get("EXPECT_OLD_LOOKUP_FANOUT") == "1":
        assert SECOND in HOSTS, HOSTS
        print(f"RED exact Firefox {driver.capabilities['browserVersion']}: popup began a second "
              "catalog CONNECT after Local only was saved while the first lookup was stalled")
        return None

    assert SECOND not in HOSTS, HOSTS
    first_before = HOSTS.count(FIRST)
    second_before = HOSTS.count(SECOND)
    driver.switch_to.window(sites)
    driver.find_element(By.XPATH, panel + "//button[normalize-space()='Remove policy']").send_keys(Keys.ENTER)
    wait.until(lambda d: "Site now inherits global settings." in d.find_element(By.XPATH, panel).text)
    driver.switch_to.window(popup)
    start_search()
    wait_finished()
    wait.until(lambda d: HOSTS.count(FIRST)>first_before and HOSTS.count(SECOND)>second_before,
               "both lookups must be reachable after a fresh policy review")
    assert driver.execute_async_script("""
      const done=arguments[arguments.length-1], open=indexedDB.open('omniscrobbler-ledger');
      open.onerror=()=>done(false);
      open.onsuccess=()=>{
        const db=open.result, tx=db.transaction(['events','queue','receipts']);
        const event=tx.objectStore('events').get('closed-proxy-fixture');
        const jobs=tx.objectStore('queue').count(), receipts=tx.objectStore('receipts').count();
        tx.onabort=()=>{ db.close();done(false); };
        tx.oncomplete=()=>{db.close();done(event.result?.status==='needs-confirmation' &&
          jobs.result===0 && receipts.result===0);};
      };
    """) is True
    return {"firstConnectBlockedByProxy": True, "localOnlySavedWhileFirstStillHeld": True,
            "secondLookupSuppressedByLocalOnly": True,
            "explicitFreshSearchReachedBothClosedProxyControls": True, "keptPendingOccurrence": True,
            "proxyForwardedNothing": True, "syntheticAccountCredentials": True}
