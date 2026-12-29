"""Install the exact Firefox ZIP, save through History, crash only that profile, reopen."""
import json
import os
import select
import shutil
import signal
import tempfile
from pathlib import Path

from selenium import webdriver
from selenium.common.exceptions import WebDriverException
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service
from selenium.webdriver.support.ui import WebDriverWait

from firefox_package_proof import ADDON_ID, verify_archive, verify_served_package

ARCHIVE = Path(os.environ["E2_FIREFOX_RELEASE_ARCHIVE"]).resolve(strict=True)
STAMP = json.loads(Path(os.environ["E2_BUILD_STAMP"]).read_text())
PACKAGE = verify_archive(ARCHIVE, STAMP, os.environ["E2_RELEASE_SOURCE_SHA"])
DRIVER = os.environ.get("GECKODRIVER") or shutil.which("geckodriver")
TITLE = "Local crash fixture <not-a-tag>"
assert DRIVER and hasattr(os, "pidfd_open") and hasattr(signal, "pidfd_send_signal"), (
    "Require Linux PID-descriptor identity for the disposable browser crash test"
)


def open_browser(profile):
    options = Options()
    options.binary_location = os.environ["FIREFOX_BINARY"]
    options.add_argument("-headless")
    options.add_argument("-profile")
    options.add_argument(str(profile))
    # Temporary add-ons must be loaded again after full browser restart. Preserve only the
    # browser-generated origin mapping used by the disposable test, exactly as a single profile.
    options.set_preference("extensions.webextensions.uuids", json.dumps({
        ADDON_ID: "5f9ba714-7ee4-4d29-84cb-421266c16f21",
    }))
    options.set_preference("network.proxy.type", 1)
    for scheme in ("http", "ssl"):
        options.set_preference(f"network.proxy.{scheme}", "127.0.0.1")
        options.set_preference(f"network.proxy.{scheme}_port", 1)
    options.set_preference("network.proxy.no_proxies_on", "")
    driver = webdriver.Firefox(options=options, service=Service(
        executable_path=DRIVER, service_args=["--allow-system-access"]))
    try:
        assert Path(driver.capabilities["moz:profile"]).resolve() == profile
        assert driver.capabilities["browserVersion"] == os.environ["E2_EXPECTED_FIREFOX_VERSION"]
        driver.set_script_timeout(8)
        assert driver.install_addon(str(ARCHIVE), temporary=True) == ADDON_ID
        before = set(driver.window_handles)
        driver.set_context("chrome")
        target = driver.execute_script("""
          const {ExtensionParent}=ChromeUtils.importESModule('resource://gre/modules/ExtensionParent.sys.mjs');
          const extension=ExtensionParent.GlobalManager.getExtension(arguments[0]);
          const target=new URL('options.html#history',extension.baseURI.spec).href;
          gBrowser.selectedTab=gBrowser.addTab(target,{
            triggeringPrincipal:Services.scriptSecurityManager.getSystemPrincipal()
          });
          return target;
        """, ADDON_ID)
        driver.set_context("content")
        wait=WebDriverWait(driver,15)
        driver.switch_to.window(wait.until(lambda d: next(iter(set(d.window_handles)-before),False)))
        wait.until(lambda d: d.current_url==target)
        verify_served_package(driver,STAMP["files"])
        return driver
    except Exception:
        driver.quit()
        raise


def snapshot(driver):
    value = driver.execute_async_script("""
      const done=arguments[arguments.length-1];
      (async()=>{
        if (!(await indexedDB.databases()).some(x=>x.name==='omniscrobbler-ledger')) return null;
        const db=await new Promise((yes,no)=>{
          const request=indexedDB.open('omniscrobbler-ledger');
          request.onsuccess=()=>yes(request.result);
          request.onerror=()=>no(request.error);
        });
        try{
          const granted=await browser.permissions.getAll();
          return await new Promise((yes,no)=>{
            const tx=db.transaction(['events','sessions','queue','receipts']);
            const events=tx.objectStore('events').getAll(),sessions=tx.objectStore('sessions').count(),
              queue=tx.objectStore('queue').count(),receipts=tx.objectStore('receipts').count();
            tx.oncomplete=()=>yes({events:events.result,sessions:sessions.result,queue:queue.result,
              receipts:receipts.result,hostGrants:granted.origins.sort()});
            tx.onabort=()=>no(tx.error);
          });
        }finally{db.close();}
      })().then(done,()=>done({failed:true}));
    """)
    assert value is None or "failed" not in value, "Failed reading the reopened History ledger"
    return value


def kill_owned_browser(driver, profile):
    pid=int(driver.capabilities["moz:processID"])
    assert pid>1 and pid not in (os.getpid(),os.getppid())
    assert profile.name=="firefox-profile" and profile.parent.name.startswith("omni-history-crash-")
    assert profile.is_dir() and profile.stat().st_uid==os.getuid()
    descriptor=os.pidfd_open(pid)
    try:
        proc=Path(f"/proc/{pid}")
        args=proc.joinpath("cmdline").read_bytes().rstrip(b"\0").decode().split("\0")
        assert proc.stat().st_uid==os.getuid() and Path(os.readlink(proc/"exe")).name in ("firefox","firefox-bin")
        assert any(option in ("-profile","--profile") and args[i+1]==str(profile)
                   for i,option in enumerate(args[:-1])), "Refusing to kill a non-fixture process"
        wait=select.poll()
        wait.register(descriptor,select.POLLIN)
        signal.pidfd_send_signal(descriptor,signal.SIGKILL)
        assert wait.poll(10000), "Did not observe the attested Firefox main process exit"
    finally:
        os.close(descriptor)
    return pid


def button(driver,text):
    return WebDriverWait(driver,15).until(lambda d: d.find_element(
        By.XPATH,"//button[normalize-space()="+json.dumps(text)+"]"))


with tempfile.TemporaryDirectory(prefix="omni-history-crash-") as folder:
    profile=Path(folder).resolve()/"firefox-profile"
    profile.mkdir()
    first=open_browser(profile)
    try:
        wait=WebDriverWait(first,15)
        initial=wait.until(lambda d:snapshot(d))
        assert initial=={"events":[],"sessions":0,"queue":0,"receipts":0,"hostGrants":[]}
        button(first,"Add manual entry").send_keys(Keys.ENTER)
        title=wait.until(lambda d:d.find_element(By.CSS_SELECTOR,'[aria-label="Manual title"]'))
        title.send_keys(TITLE)
        button(first,"Save manual entry").send_keys(Keys.ENTER)
        wait.until(lambda d:"Manual entry saved locally." in d.find_element(By.TAG_NAME,"body").text)
        state=wait.until(lambda d: (value if (value:=snapshot(d)) and len(value["events"])==1 else False))
        event=state["events"][0]
        assert event["state"]["rawTitle"]==TITLE and event["state"].get("url") == ""
        assert not event.get("destinationIds") and event.get("status")=="pending" and event['state']['connectorId']=="manual-history"
        assert {k:v for k,v in state.items() if k!="events"}=={
            "sessions":0,"queue":0,"receipts":0,"hostGrants":[]}
        origin=first.current_url.split("/options.html#",1)[0]
        with tempfile.TemporaryDirectory(prefix="omni-history-crash-wrong-") as other:
            wrong_profile=Path(other).resolve()/"firefox-profile"
            wrong_profile.mkdir()
            try:
                kill_owned_browser(first,wrong_profile)
            except AssertionError as error:
                assert "Refusing to kill a non-fixture process" in str(error)
            else:
                raise AssertionError("Wrong-profile negative control was not rejected")
        assert snapshot(first)==state, "Negative control interrupted the genuine fixture"
        first_pid=kill_owned_browser(first,profile)
    finally:
        try:
            first.quit()
        except WebDriverException:
            pass
    reopened=open_browser(profile)
    try:
        assert int(reopened.capabilities["moz:processID"])!=first_pid
        assert reopened.current_url==origin+"/options.html#history"
        wait=WebDriverWait(reopened,15)
        wait.until(lambda d:TITLE in d.find_element(By.TAG_NAME,"body").text)
        assert not reopened.find_elements(By.CSS_SELECTOR,"not-a-tag"), "History reinterpreted manual text as HTML"
        final=wait.until(lambda d:snapshot(d))
        assert final==state, "Crash/restart changed History or created provider work"
        assert verify_archive(ARCHIVE,STAMP,PACKAGE["sha"])==PACKAGE
        receipt={"schema":1,"scope":"exact-firefox-zip-installed-local-history-process-recovery",
            "status":"PASS",**PACKAGE,"browserVersion":reopened.capabilities["browserVersion"],
            "attestedProcessDied":True,"wrongProfileRejected":True,
            "differentPidSameProfile":True,"exactLedgerSurvived":True,
            "entries":len(final["events"]),"sessions":final["sessions"],"queueRows":final["queue"],
            "deliveryReceipts":final["receipts"],"hostGrantCount":len(final["hostGrants"])}
        with Path(os.environ["E2_FIREFOX_RELEASE_REPORT"]).open("x") as report:
            json.dump(receipt,report,indent=2)
            report.write("\n")
        print("PASS Firefox local History survived an attested browser process death and exact reinstall; "
              "one originless local entry, no grant, session, queue or delivery receipt")
    finally:
        reopened.quit()
