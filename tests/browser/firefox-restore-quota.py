"""Verify exact-ZIP Firefox restore rollback and recovery from native storage exhaustion."""
import json
import os
from pathlib import Path
import random
import tempfile

from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service
from selenium.webdriver.support.ui import WebDriverWait

from firefox_package_proof import ADDON_ID, verify_archive, verify_served_package

ARCHIVE = Path(os.environ["E2_FIREFOX_RELEASE_ARCHIVE"]).resolve(strict=True)
STAMP = json.loads(Path(os.environ["E2_BUILD_STAMP"]).read_text())
PACKAGE = verify_archive(ARCHIVE, STAMP, os.environ["E2_RELEASE_SOURCE_SHA"])
SECTION = "//section[h2[normalize-space()='Backup']]"
ROWS = 1_800
LIMIT_KIB = 4_096
AT = 1735689600000


def async_js(driver, code):
    result = driver.execute_async_script(
        "const done=arguments[arguments.length-1];"
        "Promise.resolve().then(async()=>{" + code + "}).then(value=>done({value}),"
        "error=>done({error:{name:error.name,message:error.message}}));"
    )
    assert "error" not in result, result
    return result.get("value")


def open_tab(driver, hash_):
    handles = set(driver.window_handles)
    driver.set_context("chrome")
    try:
        target = driver.execute_script("""
            const {ExtensionParent}=ChromeUtils.importESModule('resource://gre/modules/ExtensionParent.sys.mjs');
            const extension=ExtensionParent.GlobalManager.getExtension(arguments[0]);
            if(!extension?.temporarilyInstalled)throw new Error('Disposable installation required');
            const target=new URL('options.html'+arguments[1],extension.baseURI.spec).href;
            gBrowser.selectedTab=gBrowser.addTab(target,{
              triggeringPrincipal:Services.scriptSecurityManager.getSystemPrincipal()
            });
            return target;
        """, ADDON_ID, hash_)
    finally:
        driver.set_context("content")
    handle = WebDriverWait(driver, 15).until(lambda d: next(iter(set(d.window_handles) - handles), False))
    driver.switch_to.window(handle)
    WebDriverWait(driver, 15).until(lambda d: d.current_url == target)
    return handle


def button(d, title):
    return WebDriverWait(d, 15).until(lambda browser: next((e for e in browser.find_elements(
        By.XPATH, "//button[normalize-space()=" + json.dumps(title) + "]")
        if e.is_displayed() and e.is_enabled()), False))


def snapshot(d):
    return async_js(d, """
       if (!(await indexedDB.databases()).some(x=>x.name==='omniscrobbler-ledger')) return null;
       const db=await new Promise((resolve,reject)=>{
         const req=indexedDB.open('omniscrobbler-ledger'); req.onsuccess=()=>resolve(req.result);
         req.onerror=()=>reject(req.error);
       });
       try {
         const permissions=await browser.permissions.getAll();
         return await new Promise((resolve,reject)=>{
           const tx=db.transaction(['events','sessions','queue','receipts','meta']);
           const events=tx.objectStore('events').getAll();
           const sessions=tx.objectStore('sessions').count();
           const queue=tx.objectStore('queue').count();
           const receipts=tx.objectStore('receipts').count();
           const ready=tx.objectStore('meta').get('migrationVersion');
           tx.onabort=()=>reject(tx.error);
           tx.oncomplete=()=>resolve(ready.result?.value===1?{
             records:events.result.length,
             baseline:events.result.find(row=>row.state.rawTitle==='Existing local viewing'),
             fixtureRows:events.result.filter(row=>/^storage-quota-[0-9]+$/.test(row.id)).length,
             inert:events.result.every(row=>row.status==='pending' && !row.destinationIds?.length),
             queue:queue.result,receipts:receipts.result,sessions:sessions.result,grants:permissions.origins
           }:null);
         });
       } finally {db.close();}
    """)


def backup_file(path):
    chooser = random.Random(203744)
    alphabet = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
    def record(index):
        raw = f"Fixture restore {index:04d} " + ''.join(chooser.choices(alphabet, k=440))
        return {"id":f"storage-quota-{index}","createdAt":AT,"status":"pending","attempts":0,
                "delivered":{},"state":{"connectorId":"generic-video","kind":"movie","rawTitle":raw,
                "progress":1,"paused":False,"url":"https://fixture.invalid/movie","capturedAt":AT}}
    path.write_text(json.dumps({"version":2,"exportedAt":AT,"store":{"history":[record(i) for i in range(ROWS)]}}))
    return path


def select_file(d, path):
    d.find_element(By.XPATH, SECTION + "//label[contains(@class,'import')]//input[@type='file']").send_keys(str(path))
    WebDriverWait(d, 20).until(
        lambda b: f"{ROWS} new; 0 already present." in b.find_element(By.XPATH, SECTION).text)
    button(d, "Restore reviewed file")


opts = Options()
opts.binary_location = os.environ["FIREFOX_BINARY"]
opts.add_argument("-headless")
opts.set_preference("dom.quotaManager.temporaryStorage.fixedLimit", LIMIT_KIB)
opts.set_preference("network.proxy.type", 1)
opts.set_preference("network.proxy.no_proxies_on", "")
for scheme in ("http", "ssl"):
    opts.set_preference(f"network.proxy.{scheme}", "127.0.0.1")
    opts.set_preference(f"network.proxy.{scheme}_port", 1)

with tempfile.TemporaryDirectory(prefix="omni-backup-quota-") as temp, webdriver.Firefox(
    options=opts, service=Service(executable_path=os.environ["GECKODRIVER"],
                                  service_args=["--allow-system-access"])
) as driver:
    version = driver.capabilities["browserVersion"]
    assert version == os.environ["E2_EXPECTED_FIREFOX_VERSION"]
    assert driver.install_addon(str(ARCHIVE), temporary=True) == ADDON_ID
    driver.set_script_timeout(25)
    wait = WebDriverWait(driver, 15)
    open_tab(driver, '#history')
    verify_served_package(driver, STAMP["files"])
    init = wait.until(snapshot)
    assert init == dict(records=0, baseline=None, fixtureRows=0, inert=True, queue=0, receipts=0, sessions=0, grants=[]), init
    button(driver, "Add manual entry").send_keys(Keys.ENTER)
    driver.find_element(By.CSS_SELECTOR, '[aria-label="Manual title"]').send_keys("Existing local viewing")
    button(driver, "Save manual entry").send_keys(Keys.ENTER)
    wait.until(lambda b: "Manual entry saved locally." in b.find_element(By.TAG_NAME, "body").text)
    baseline = snapshot(driver)
    assert baseline["records"] == 1 and baseline["baseline"]["state"]["connectorId"] == "manual-history"

    open_tab(driver, '#preferences')
    document_time = driver.execute_script("return performance.timeOrigin")
    file = backup_file(Path(temp) / "bounded-backup.json")
    select_file(driver, file)
    assert snapshot(driver) == baseline, "Preview modified the durable ledger"
    used = async_js(driver, """
      const db=await new Promise((resolve,reject)=>{
        const req=indexedDB.open('omni-disposable-quota-fill',1);
        req.onupgradeneeded=()=>req.result.createObjectStore('payload');
        req.onsuccess=()=>resolve(req.result); req.onerror=()=>reject(req.error);
      });
      let count=0, failure, state;
      try {
        for (let i=0;i<20;i++) {
          const bytes=new Uint8Array(192*1024);
          for(let n=0;n<bytes.length;n+=65536) crypto.getRandomValues(bytes.subarray(n,n+65536));
          state=await new Promise(resolve=>{
            const t=db.transaction('payload','readwrite');
            const req=t.objectStore('payload').add(new Blob([bytes]),i);
            t.oncomplete=()=>resolve('committed');
            t.onabort=()=>resolve(req.error?.name??t.error?.name??'missing-error');
          });
          if(state!=='committed'){failure=state;break;}
          count++;
          const e=await navigator.storage.estimate();
          if (e.quota-e.usage < 300*1024) break;
        }
        const e=await navigator.storage.estimate();
        return {quota:e.quota,usage:e.usage,count,failure};
      } finally {db.close();}
    """)
    assert used["count"] > 0 and used["quota"] == LIMIT_KIB * 1024, used
    assert used["quota"] - used["usage"] < 340*1024, used
    assert snapshot(driver)==baseline, "Fixture storage changed existing History"
    button(driver, "Restore reviewed file").send_keys(Keys.ENTER)
    message = WebDriverWait(driver, 25).until(lambda b: next((e.text for e in b.find_elements(
        By.XPATH, SECTION+"//*[@role='alert' or @role='status']")
        if e.is_displayed() and e.text and ('quota' in e.text.lower() or 'storage' in e.text.lower() or 'restored' in e.text.lower())),False))
    assert message == "Not enough storage to import this backup. Keep the original file.", message
    assert snapshot(driver) == baseline, "Aborted restore changed the user’s existing History"
    print(json.dumps({"stage":"native-quota-failure","message":message,
                      "historyRows":snapshot(driver)["records"],"fixtureStorage":used}),flush=True)
    reclaimed = async_js(driver, """
      await new Promise((resolve,reject)=>{
        const req=indexedDB.deleteDatabase('omni-disposable-quota-fill');
        req.onsuccess=resolve; req.onerror=()=>reject(req.error);
        req.onblocked=()=>reject(Error('Disposable quota database still open'));
      });
      return await navigator.storage.estimate();
    """)
    assert reclaimed["quota"] == used["quota"] and reclaimed["usage"] < 256 * 1024, reclaimed
    select_file(driver, file)
    assert snapshot(driver) == baseline, "Re-review made a partial write"
    button(driver, "Restore reviewed file").click()
    success = f"Restored {ROWS} entries locally. No delivery was queued."
    retry = WebDriverWait(driver, 25).until(lambda b: next((e.text for e in b.find_elements(
        By.XPATH, SECTION + "//*[@role='alert' or @role='status']")
        if e.is_displayed() and e.text and 'File review' not in e.text), False))
    assert retry == success, retry
    assert driver.execute_script("return performance.timeOrigin") == document_time
    expected = dict(baseline, records=ROWS + 1, fixtureRows=ROWS)
    assert snapshot(driver) == expected
    driver.refresh()
    final = wait.until(snapshot)
    assert final == expected
    verify_served_package(driver, STAMP["files"])
    assert verify_archive(ARCHIVE, STAMP, PACKAGE["sha"]) == PACKAGE
    print(json.dumps({"scope":"native-low-quota-exact-zip-single-file-restore","status":"PASS",
        **PACKAGE,"browserVersion":version,"quotaBytes":used["quota"],"previewReadOnly":True,
        "nativeQuotaMessage":message,"atomicAbortPreserved":True,"explicitReReview":True,"sameDocumentRetry":True,
        "reloadedRows":final["records"],"queueRows":0,"deliveryReceipts":0,"hostGrants":0}),flush=True)
