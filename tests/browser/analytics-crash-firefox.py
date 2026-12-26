"""Real Firefox/Linux process-death rehearsal; disposable extension profile only."""
import json
import os
import signal
import shutil
import sys
import tempfile
import time
from pathlib import Path

from selenium import webdriver
from selenium.common.exceptions import WebDriverException
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service
from selenium.webdriver.support.ui import WebDriverWait

ADDON = "omniscrobbler@shivammahajan.com"
APP = Path(sys.argv[1] if len(sys.argv) > 1 else ".output/firefox-mv3").resolve()
DRIVER = os.environ.get("GECKODRIVER") or shutil.which("geckodriver")
CONTROL = "omniscrobbler-crash-unrelated-control"
assert APP.joinpath("manifest.json").is_file() and DRIVER
assert json.loads(APP.joinpath("manifest.json").read_text())["browser_specific_settings"]["gecko"]["id"] == ADDON
assert sys.platform.startswith("linux"), "The PID/profile safety fence uses Linux /proc"


def open_browser(profile):
    opts = Options()
    opts.add_argument("-headless")
    opts.add_argument("-profile")
    opts.add_argument(str(profile))
    if os.environ.get("FIREFOX_BINARY"):
        opts.binary_location = os.environ["FIREFOX_BINARY"]
    opts.set_preference("extensions.webextensions.uuids", json.dumps({
        ADDON: "f0912ffc-5b1b-4dce-a364-80f71e9db7ea",
    }))
    opts.set_preference("network.proxy.type", 1)
    for scheme in ("http", "ssl"):
        opts.set_preference(f"network.proxy.{scheme}", "127.0.0.1")
        opts.set_preference(f"network.proxy.{scheme}_port", 1)
    opts.set_preference("network.proxy.no_proxies_on", "")
    browser = webdriver.Firefox(
        options=opts, service=Service(executable_path=DRIVER, service_args=["--allow-system-access"]),
    )
    assert Path(browser.capabilities["moz:profile"]).resolve() == profile
    browser.set_script_timeout(10)
    assert browser.install_addon(str(APP), temporary=True) == ADDON
    browser.set_context("chrome")
    base = browser.execute_script("""
      const {ExtensionParent}=ChromeUtils.importESModule('resource://gre/modules/ExtensionParent.sys.mjs');
      const base=ExtensionParent.GlobalManager.getExtension(arguments[0]).baseURI.spec;
      gBrowser.selectedTab=gBrowser.addTab(base+'options.html#history',{
        triggeringPrincipal:Services.scriptSecurityManager.getSystemPrincipal(),
      });
      return base;
    """, ADDON)
    browser.set_context("content")
    browser.switch_to.window(WebDriverWait(browser, 15).until(
        lambda d: d.window_handles[-1] if len(d.window_handles) > 1 else False))
    WebDriverWait(browser, 15).until(lambda d: d.current_url == base + "options.html#history")
    WebDriverWait(browser, 15).until(lambda d: database(d).get("ready"))
    return browser


def database(browser, mode="inspect", candidate=""):
    result = browser.execute_async_script("""
      const mode=arguments[0], candidate=arguments[1], control=arguments[2], done=arguments[arguments.length-1];
      (async()=>{
        if (!(await indexedDB.databases()).some(x=>x.name==='omniscrobbler-ledger')) return {ready:false};
        const opened=await new Promise((ok,bad)=>{
          const r=indexedDB.open('omniscrobbler-ledger'); r.onsuccess=()=>ok(r.result); r.onerror=()=>bad(r.error);
        });
        try {
          if (mode==='seed') {
            await new Promise((ok,bad)=>{
              const tx=opened.transaction('events','readwrite',{durability:'strict'}), s=tx.objectStore('events');
              const createdAt=Date.now()-10000;
              for(let i=0;i<1200;i++){
                const title=i<5?'Crash proof favourite':'Crash proof title '+i;
                s.add({id:'crash-proof-'+i,createdAt, status:'pending',attempts:0,delivered:{},resolutionPending:false,
                  state:{connectorId:'generic',kind:'movie',rawTitle:title,url:'https://example.test/watch',
                         progress:1,paused:false,capturedAt:createdAt}});
              }
              tx.oncomplete=ok;tx.onabort=()=>bad(tx.error);
            });
            await new Promise((ok,bad)=>{
              const req=indexedDB.open(control,1);
              req.onupgradeneeded=()=>req.result.createObjectStore('sentinel').put('keep','exists');
              req.onsuccess=()=>{req.result.close();ok();};req.onerror=()=>bad(req.error);
            });
          }
          return await new Promise((ok,bad)=>{
            const tx=opened.transaction(['events','queue','receipts','meta']);
            const count=tx.objectStore('events').count(), q=tx.objectStore('queue').count(),
              r=tx.objectStore('receipts').count(), meta=tx.objectStore('meta'), marker=meta.get('migrationVersion'),
              lease=meta.get('cs-104:scratch:'+candidate),
              own=tx.objectStore('events').get('crash-proof-0');
            tx.oncomplete=()=>ok({ready:marker.result?.value===1, rows:count.result,q:q.result,r:r.result,
              lease:!!lease.result, deleting:!!lease.result?.deleting, witness:own.result?.state.rawTitle,
            });
            tx.onabort=()=>bad(tx.error);
          });
        } finally { opened.close(); }
      })().then(done, e=>done({error:String(e)}));
    """, mode, candidate, CONTROL)
    assert "error" not in result, result
    return result


def interrupt_stats(browser):
    witness = browser.execute_async_script('''
      const done=arguments[arguments.length-1];
      (async()=>{
        const before=(await indexedDB.databases()).map(row=>row.name);
        location.hash='stats';
        const until=performance.now()+7500;
        for (;;) {
          if (performance.now()>=until) throw new Error('no Stats scratch: '+JSON.stringify((await indexedDB.databases()).map(row=>row.name))+' / '+(document.querySelector('[role=alert]')?.textContent??'no Stats alert'));
          const name=(await indexedDB.databases()).map(row=>row.name).find(name=>
            !before.includes(name)&&/^omniscrobbler-cs(?:101-titles|104-scratch)-[a-f0-9-]{36}$/.test(name));
          if (name) {
            const held=await new Promise((ok,bad)=>{
              const req=indexedDB.open(name);
              req.onupgradeneeded=()=>{req.transaction.abort();bad(new Error('scratch disappeared before witness'));};
              req.onerror=()=>bad(req.error);
              req.onsuccess=()=>ok(req.result);
            });
            window.omniDisposableScratchHold=held;
            for (;;) {
              const count=await new Promise((ok,bad)=>{
                const req=held.transaction('meta').objectStore('meta').get('Crash proof favourite');
                req.onsuccess=()=>ok(req.result?.count);
                req.onerror=()=>bad(req.error);
              });
              if (count===5) return {name, count};
              if (performance.now()>=until) throw new Error('scratch tally was never persisted');
              await new Promise(ok=>setTimeout(ok,10));
            }
          }
          await new Promise(ok=>setTimeout(ok,10));
        }
      })().then(done,e=>done({error:String(e)}));
    ''')
    assert witness.get("count") == 5, witness
    return witness


def kill_disposable(browser, profile):
    pid = int(browser.capabilities["moz:processID"])
    proc = Path(f"/proc/{pid}")
    argv = proc.joinpath("cmdline").read_bytes().rstrip(b"\0").decode().split("\0")
    assert pid > 1 and proc.stat().st_uid == os.getuid()
    assert "firefox" in Path(os.readlink(proc / "exe")).name.lower()
    assert any(value in ("-profile", "--profile") and argv[i + 1] == str(profile)
               for i, value in enumerate(argv[:-1])), "Refusing to signal an unverified profile"
    os.kill(pid, signal.SIGKILL)
    deadline = time.monotonic() + 8
    while time.monotonic() < deadline:
        if not proc.exists():
            return
        try:
            if proc.joinpath("stat").read_text().split(") ", 1)[1].startswith("Z "):
                return
        except FileNotFoundError:
            return
        time.sleep(0.05)
    raise RuntimeError("Firefox did not stop after SIGKILL")


with tempfile.TemporaryDirectory(prefix="omni-disposable-firefox-crash-") as temp:
    profile = Path(temp).resolve()
    browser = open_browser(profile)
    version = browser.capabilities["browserVersion"]
    try:
        seeded = database(browser, "seed")
        assert seeded["rows"] == 1200 and seeded["q"] == seeded["r"] == 0, seeded
        scratch = interrupt_stats(browser)["name"]
        if scratch.startswith("omniscrobbler-cs104-scratch-"):
            # A real second IDB connection deliberately blocks the product's normal cleanup.
            # Verify the persisted deletion claim before killing the browser; no clock edits.
            assert WebDriverWait(browser, 15).until(lambda d: database(d, candidate=scratch)["deleting"])
        else:
            assert not database(browser, candidate=scratch)["lease"]
        print(f"Firefox {version}: real Stats spilled title data; cleanup deliberately blocked; terminating disposable main process", flush=True)
        kill_disposable(browser, profile)
    finally:
        try:
            browser.quit()
        except WebDriverException:
            pass
    browser = open_browser(profile)
    try:
        records = database(browser, candidate=scratch)
        assert records["rows"] == 1200 and records["q"] == records["r"] == 0, records
        assert records["witness"] == "Crash proof favourite", records
        def names(d):
            return d.execute_async_script("const done=arguments[arguments.length-1]; indexedDB.databases().then(rows=>done(rows.map(row=>row.name)));")
        WebDriverWait(browser, 10).until(lambda d: CONTROL in names(d))
        WebDriverWait(browser, 12).until(
            lambda d: scratch not in names(d) and not database(d, candidate=scratch)["lease"],
            "analytics scratch survives genuine Firefox SIGKILL/restart",
        )
        browser.execute_script("location.hash='stats';")
        assert WebDriverWait(browser, 15).until(lambda d: d.execute_script("""
          const body=document.body.textContent;
          return body.includes('Completed activity records: 1200') && body.includes('Crash proof favourite');
        """)), "Reopened Stats did not use durable History"
        assert CONTROL in names(browser)
        print(f"PASS Firefox {version}: PID-attested SIGKILL/restart removed only the abandoned Stats scratch; "
              "all 1,200 fixture History rows, a foreign DB, zero queue/receipt rows and a clean Stats recount survived")
    finally:
        browser.quit()
