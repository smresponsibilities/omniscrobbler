"""Exact installed Firefox: metadata races, reviewed deletion and last-work recovery."""
import json
import os
from pathlib import Path

from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service
from selenium.webdriver.support.ui import Select, WebDriverWait

from firefox_package_proof import ADDON_ID, verify_archive, verify_served_package

ARCHIVE=Path(os.environ["E2_FIREFOX_RELEASE_ARCHIVE"]).resolve(strict=True)
STAMP=json.loads(Path(os.environ["E2_BUILD_STAMP"]).read_text())
PROOF=verify_archive(ARCHIVE,STAMP,os.environ["E2_RELEASE_SOURCE_SHA"])
EMPTY={"version":1,"works":[],"occurrences":[],"edges":[]}
PRIVATE="Synthetic removable private note"
NEWER="Second tab’s note"
STATUS="//label[starts-with(normalize-space(),'Change status')]/select"


def wait(driver, condition, reason=""):
    return WebDriverWait(driver,15).until(condition,reason)


def enabled(driver, xpath):
    return wait(driver,lambda d: next((e for e in d.find_elements(By.XPATH,xpath)
        if e.is_displayed() and e.is_enabled()),False),xpath)


def button(driver, name):
    enabled(driver,"//button[normalize-space()="+json.dumps(name)+"]").send_keys(Keys.ENTER)


def field(driver, name, tag="input"):
    return enabled(driver,"//label[starts-with(normalize-space(),"+json.dumps(name)+")]/"+tag)


def text(driver, value):
    wait(driver,lambda d: value in d.find_element(By.TAG_NAME,"body").text,value)


def replace(control, value):
    control.send_keys(Keys.CONTROL, "a")
    control.send_keys(Keys.BACKSPACE)
    if value:
        control.send_keys(value)
    assert control.get_attribute("value")==value


def open_journal(driver):
    previous=set(driver.window_handles)
    driver.set_context("chrome")
    try:
        target=driver.execute_script("""
          const {ExtensionParent}=ChromeUtils.importESModule('resource://gre/modules/ExtensionParent.sys.mjs');
          const extension=ExtensionParent.GlobalManager.getExtension(arguments[0]);
          if (!extension?.temporarilyInstalled) throw new Error('Expected disposable package install');
          const url=new URL('options.html#journal',extension.baseURI.spec).href;
          gBrowser.selectedTab=gBrowser.addTab(url,{
            triggeringPrincipal:Services.scriptSecurityManager.getSystemPrincipal()});
          return url;
        """,ADDON_ID)
    finally:
        driver.set_context("content")
    driver.switch_to.window(wait(driver,lambda d: next(iter(set(d.window_handles)-previous),False)))
    wait(driver,lambda d: d.current_url==target)
    return driver.current_window_handle


def read(driver):
    value=driver.execute_async_script("""
      const done=arguments[arguments.length-1];
      (async()=>{
        const [permissions,scripts,stored]=await Promise.all([
          browser.permissions.getAll(),browser.scripting.getRegisteredContentScripts(),
          browser.storage.local.get('journal:v1')]);
        if (!(await indexedDB.databases()).some(row=>row.name==='omniscrobbler-ledger')) return null;
        const db=await new Promise((yes,no)=>{
          const r=indexedDB.open('omniscrobbler-ledger');
          r.onsuccess=()=>yes(r.result);r.onerror=()=>no(r.error);
        });
        try {
          return await new Promise((yes,no)=>{
            const names=['events','sessions','queue','receipts'];
            const tx=db.transaction(names);
            const reads=names.map(name=>tx.objectStore(name).count());
            tx.oncomplete=()=>yes({journal:stored['journal:v1']??null,grants:permissions.origins.sort(),
              scripts:scripts.length,counts:reads.map(r=>r.result)});
            tx.onabort=()=>no(tx.error);
          });
        } finally { db.close(); }
      })().then(done,()=>done({failed:true}));
    """)
    if value is None:
        return None
    stored=value.pop("journal")
    assert value=={"grants":[],"scripts":0,"counts":[0,0,0,0]},value
    return {"data":stored}


def row(driver):
    return read(driver)["data"]["works"][0]


def begin_edit(driver):
    button(driver,"Edit work metadata in form above")
    enabled(driver,"//button[normalize-space()='Save metadata']")


def save(driver):
    button(driver,"Save metadata")
    text(driver,"Work metadata updated.")


def reload(driver):
    driver.refresh()
    enabled(driver,"//button[normalize-space()='Edit work metadata in form above']")


def delete(driver):
    button(driver,"Delete work")
    prompt=wait(driver,lambda d:d.switch_to.alert)
    assert prompt.text.startswith("Delete this work, its editions, bookmarks")
    prompt.accept()


opts=Options()
opts.binary_location=os.environ["FIREFOX_BINARY"]
opts.add_argument("-headless")
opts.set_preference("network.proxy.type",1)
opts.set_preference("network.proxy.no_proxies_on","")
opts.set_preference("network.proxy.failover_direct",False)
for scheme in ("http","ssl"):
    opts.set_preference("network.proxy."+scheme,"127.0.0.1")
    opts.set_preference("network.proxy."+scheme+"_port",1)
with webdriver.Firefox(options=opts, service=Service(executable_path=os.environ["GECKODRIVER"],
        service_args=["--allow-system-access"])) as driver:
    assert driver.capabilities["browserVersion"]==os.environ["E2_EXPECTED_FIREFOX_VERSION"]
    assert driver.install_addon(str(ARCHIVE),temporary=True)==ADDON_ID
    left=open_journal(driver)
    verify_served_package(driver, STAMP["files"])
    assert wait(driver,read)=={"data":None}
    field(driver,"Title").send_keys("Original fixture work")
    field(driver,"Private note","textarea").send_keys(PRIVATE)
    button(driver,"Add work")
    text(driver,"Work saved locally.")
    baseline=row(driver)
    assert baseline["note"]==PRIVATE
    begin_edit(driver)
    replace(field(driver,"Title"),"Renamed fixture work")

    right=open_journal(driver)
    begin_edit(driver)
    replace(field(driver,"Private note","textarea"),"")
    save(driver)
    assert row(driver)["note"]==""
    driver.switch_to.window(left)
    save(driver)
    if os.environ.get("E2_REPRO_EXPECT_STALE_NOTE")=="1":
        assert row(driver)["note"]==PRIVATE and row(driver)["title"]=="Renamed fixture work"
        print("REPRO installed old Firefox ZIP resurrected the private note deleted in the other Journal tab")
        raise SystemExit(0)
    assert row(driver)=={**baseline,"note":"","title":"Renamed fixture work"}

    begin_edit(driver)
    replace(field(driver,"Private note","textarea"),"Unsaved left draft")
    driver.switch_to.window(right)
    reload(driver)
    begin_edit(driver)
    replace(field(driver,"Private note","textarea"),NEWER)
    save(driver)
    newer=row(driver)
    driver.switch_to.window(left)
    button(driver,"Save metadata")
    text(driver,"These work details changed in another tab.")
    assert field(driver,"Private note","textarea").get_attribute("value")=="Unsaved left draft"
    assert row(driver)==newer
    button(driver,"Cancel edit")
    button(driver,"Undo metadata edit")
    text(driver,"Work metadata restored.")
    assert row(driver)=={**newer,"title":baseline["title"]}

    enabled(driver,"//span[normalize-space()='Work saved.']/../button[normalize-space()='Undo']").send_keys(Keys.ENTER)
    text(driver,"This work changed after it was added. Nothing was removed.")
    assert row(driver)["note"]==NEWER
    Select(enabled(driver,STATUS)).select_by_value("active")
    text(driver,"Status saved.")
    driver.switch_to.window(right)
    reload(driver)
    Select(enabled(driver,STATUS)).select_by_value("finished")
    text(driver,"Status saved.")
    driver.switch_to.window(left)
    button(driver,"Undo status change")
    text(driver,"This work status changed after your edit. Nothing was undone.")
    assert row(driver)["status"]=="finished"

    driver.switch_to.window(right)
    replace(field(driver,"Reported minutes"),"12")
    button(driver,"Log session")
    text(driver,"Self-reported session added.")
    latest=read(driver)["data"]
    assert len(latest["occurrences"])==1 and latest["occurrences"][0]["minutes"]==12
    driver.switch_to.window(left)
    delete(driver)
    text(driver,"This work or its activity changed. Review it again before deleting.")
    assert read(driver)=={"data":latest}
    text(driver,"12 min")
    delete(driver)
    text(driver,"Work deleted. Undo is available.")
    assert read(driver)=={"data":EMPTY}
    button(driver,"Undo work deletion")
    text(driver,"Work restored.")
    assert read(driver)=={"data":latest}
    reload(driver)
    assert read(driver)=={"data":latest}
    verify_served_package(driver, STAMP["files"])
    assert verify_archive(ARCHIVE,STAMP,PROOF["sha"])==PROOF
    with Path(os.environ["E2_FIREFOX_RELEASE_REPORT"]).open("x") as report:
        json.dump({"schema":1,"status":"PASS","scope":"exact-firefox-zip-local-journal-work-lifecycle",
            **PROOF,"browserVersion":driver.capabilities["browserVersion"],
            "privateNoteDeletionPreserved":True,"conflictingDraftPreserved":True,
            "fieldScopedUndoPreservedConcurrentNote":True,"staleUndoAddRefused":True,
            "staleStatusUndoRefused":True,"unreviewedSessionPreserved":True,
            "lastWorkUndoRestoredAfterReload":True,"hostGrants":0,"historyRows":0,
            "queueRows":0,"deliveryReceipts":0},report,indent=2)
        report.write("\n")
    print("PASS installed exact Firefox Journal work lifecycle: private note not resurrected, "
          "conflicts preserve draft and newer changes, last-work deletion is reversible")
