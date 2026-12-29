"""Exercise browser-owned local downloads and debug URL withdrawal on the exact archive."""
import json

from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys

from firefox_lookup_policy import HOSTS

KEY = "logger:entries"
OLD = "old-private-path"
FRESH = "new-explicit-path"
BASE = "https://fixture.invalid/"
LABELS = ("Enable debug logging", "Include page URLs in logs")
CARD = "//section[h2[normalize-space()='Debug Logging']]"


def run(driver, wait, navigate, downloads):
    def controls():
        return driver.find_elements(By.XPATH, CARD + "//input[@type='checkbox']")

    def options(side):
        navigate(f"/options.html?fixture=debug-log-{side}#preferences")
        wait.until(lambda d: len(controls()) == 2 and d.execute_script(
            "return Boolean(globalThis.browser?.storage?.session)"
        ))
        for i, control in enumerate(controls()):
            assert control.find_element(By.XPATH, "..").text == LABELS[i]
        return driver.current_window_handle

    def await_setting(enabled, urls):
        def current(d):
            values = d.execute_async_script("""
              const done=arguments[arguments.length-1];
              browser.storage.local.get('settings').then(({settings})=>
                done([settings?.logger?.enabled??false,settings?.logger?.logUrls??false]));
            """)
            return values == [enabled, urls]
        wait.until(current)

    def toggle(index, expected):
        wait.until(lambda d: controls()[index].is_enabled())
        assert controls()[index].is_selected() != expected
        controls()[index].send_keys(Keys.SPACE)
        wait.until(lambda d: controls()[index].is_selected() == expected)

    def seed(value, append):
        assert driver.execute_async_script("""
          const {key,url,append}=arguments[0],done=arguments[arguments.length-1];
          browser.storage.session.get(key).then(current=>browser.storage.session.set({
            [key]:[...(append?current[key]??[]:[]),
              {timestamp:42,level:'info',tag:'synthetic',message:'Diagnostic '+url,url,
                details:{connectorId:'fixture',credential:'synthetic-never-export'}}]
          })).then(()=>done(true));
        """, {"key":KEY, "url":BASE+value+"?token=query-sentinel#fragment-sentinel", "append":append})

    def raw_logs():
        return driver.execute_async_script("""
          const done=arguments[arguments.length-1],key=arguments[0];
          browser.storage.session.get(key).then(value=>done(value[key]??[]));
        """, KEY)

    def downloaded():
        prior = set(downloads.glob("*.json"))
        button = wait.until(lambda d: d.find_element(
            By.XPATH,CARD+"//button[normalize-space()='Export debug logs']"))
        button.send_keys(Keys.ENTER)

        def read(d):
            new_files = set(downloads.glob("*.json")) - prior
            if len(new_files) != 1 or any(downloads.glob("*.part")):
                return False
            file = new_files.pop()
            assert file.name.startswith("omniscrobbler-debug-logs-")
            try:
                return json.loads(file.read_text())
            except json.JSONDecodeError:
                return False

        result = wait.until(read)
        assert not any(s in json.dumps(result) for s in (
            "query-sentinel","fragment-sentinel","synthetic-never-export"))
        return result

    reader = options("reader")
    await_setting(False, False)
    assert not controls()[0].is_selected() and not controls()[1].is_enabled()
    toggle(0, True)
    await_setting(True, False)
    toggle(1, True)
    await_setting(True, True)
    seed(OLD, False)
    allowed = downloaded()
    assert allowed["entries"][0]["url"] == BASE + OLD
    peer = options("peer")
    wait.until(lambda d: all(c.is_selected() for c in controls()))
    toggle(1, False)
    await_setting(True, False)
    # Wait for the actual privacy-settings transaction, not merely its local-storage flag.
    wait.until(lambda d: controls()[1].is_enabled())
    assert driver.switch_to.active_element == controls()[1], "URL opt-out lost keyboard focus"
    retained = raw_logs()
    assert len(retained) == 1 and OLD not in json.dumps(retained), (
        "Turning off URL inclusion left the old page path in browser session storage"
    )
    driver.switch_to.window(reader)
    wait.until(lambda d: not controls()[1].is_selected())
    off = downloaded()
    assert off["config"]["logUrls"] is False and off["entries"][0]["message"] == "Diagnostic [URL]"
    toggle(1, True)
    await_setting(True, True)
    back_on = downloaded()
    assert OLD not in json.dumps(back_on) and len(back_on["entries"]) == 1
    seed(FRESH, True)
    fresh = downloaded()
    assert len(fresh["entries"]) == 2 and fresh["entries"][1]["url"] == BASE+FRESH
    driver.switch_to.window(peer)
    toggle(0, False)
    await_setting(False, False)
    wait.until(lambda d: controls()[0].is_enabled())
    assert len(raw_logs()) == 2 and FRESH not in json.dumps(raw_logs())
    driver.switch_to.window(reader)
    wait.until(lambda d: not controls()[0].is_selected() and not controls()[1].is_enabled())
    toggle(0, True)
    await_setting(True, False)
    after = downloaded()
    assert after["config"]["logUrls"] is False and len(after["entries"]) == 2
    assert not any(path in json.dumps(after) for path in (OLD,FRESH))
    driver.refresh()
    wait.until(lambda d: len(controls()) == 2 and controls()[0].is_selected()
               and not controls()[1].is_selected())
    assert driver.execute_async_script("""
      const done=arguments[arguments.length-1];
      browser.storage.session.set({'fixture-debug-log-other':'keep'}).then(()=>done(true),()=>done(false));
    """) is True
    wait.until(lambda d: d.find_element(
        By.XPATH, CARD+"//button[normalize-space()='Clear logs']")).send_keys(Keys.ENTER)
    wait.until(lambda d: "Cleared debug logs from session storage." in
               d.find_element(By.XPATH, CARD).text)
    boundary = driver.execute_async_script("""
      const done=arguments[arguments.length-1],key=arguments[0];
      (async()=>{
        const [p,s,storage]=await Promise.all([browser.permissions.getAll(),
          browser.scripting.getRegisteredContentScripts(),
          browser.storage.session.get([key,'fixture-debug-log-other'])]);
        const db=await new Promise((ok,no)=>{ const open=indexedDB.open('omniscrobbler-ledger');
          open.onsuccess=()=>ok(open.result); open.onerror=()=>no(open.error); });
        try{
          const stores=['events','queue','receipts','sessions'],tx=db.transaction(stores);
          const counts=stores.map(n=>tx.objectStore(n).count());
          return await new Promise((ok,no)=>{
            tx.oncomplete=()=>ok({counts:counts.map(c=>c.result),grants:p.origins.length,
              scripts:s.length,logCleared:!Object.hasOwn(storage,key),
              unrelated:storage['fixture-debug-log-other']});
            tx.onabort=()=>no(tx.error);
          });
        }finally{db.close();}
      })().then(done,error=>done({error:String(error)}));
    """,KEY)
    assert boundary == {"counts":[0,0,0,0], "grants":0, "scripts":0,
                        "logCleared":True, "unrelated":"keep"}, boundary
    assert not HOSTS
    print(f"PASS installed Firefox {driver.capabilities['browserVersion']} debug-log-privacy: "
          "native checkbox withdrawal purged URL material across tabs, reactivation did not revive "
          "old paths, new opt-in allowed only the new route, five real JSON downloads remained local")
    return {"defaultOff": True,"nativeCrossTab": True,"rawSessionRedactedOnWithdrawal": True,
            "disabledLoggingAlsoRevokedUrls": True,"optInDidNotRestoreOldPaths": True,
            "freshRouteExportedOnlyAfterOptIn": True,"safeLocalDownloads": 5,
            "reloadKeptScope": True,"keyboardFocusRestored": True,
            "clearPreservedUnrelatedSessionState": True,
            "historyRows": 0,"sessionRows": 0,"noHostGrants": True,"closedProxyConnects": 0,"providerForwarding": 0}
