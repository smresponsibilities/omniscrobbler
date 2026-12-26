"""Exercise exact packaged Firefox native observation import and two-tab review."""
from hashlib import sha256
import json
import os
from pathlib import Path
import tempfile

from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service
from selenium.webdriver.support import expected_conditions as conditions
from selenium.webdriver.support.ui import WebDriverWait

from firefox_package_proof import ADDON_ID, verify_archive, verify_served_package

ARCHIVE = Path(os.environ["E2_FIREFOX_RELEASE_ARCHIVE"]).resolve(strict=True)
STAMP = json.loads(Path(os.environ["E2_BUILD_STAMP"]).read_text())
PACKAGE = verify_archive(ARCHIVE, STAMP, os.environ["E2_RELEASE_SOURCE_SHA"])
MANUAL_TITLE = "Local History boundary control"
EXPECTED_FIELDS = {"source", "app", "title", "artist", "position", "duration", "playing", "at"}


def synthetic(source, app, at, position, title):
    return dict(version=1, source=source, app=app, title=title, artist="Synthetic artist",
                position=position, duration=100, playing=True, at=at,
                privatePath="/never-persist/fixture", trackId="do-not-retain-fixture-id")


def save_rows(folder, filename, rows):
    path = folder / filename
    path.write_text("".join(json.dumps(row) + "\n" for row in rows), encoding="utf-8")
    return path


opts=Options()
opts.binary_location=os.environ["FIREFOX_BINARY"]
opts.add_argument("-headless")
# This browser journey requires no HTTP(S), including no external provider access.
opts.set_preference("network.proxy.type",1)
opts.set_preference("network.proxy.no_proxies_on","")
for scheme in ("http","ssl"):
    opts.set_preference("network.proxy."+scheme,"127.0.0.1")
    opts.set_preference("network.proxy."+scheme+"_port",1)

with tempfile.TemporaryDirectory(prefix="omni-native-file-review-") as temp:
    fixture=Path(temp)
    synthetic_rows=[
        synthetic("mpris","fixture-mpris",1700000000000,10,"MPRIS fixture <not-a-tag>"),
        synthetic("gsmtc","fixture-gsmtc",1700000000001,20,"Windows source fixture"),
    ]
    initial=save_rows(fixture,"first.jsonl",synthetic_rows+[synthetic_rows[0]])
    next_file=save_rows(fixture,"next.jsonl",[
        synthetic("mpris","fixture-mpris",1700000000002,30,"New MPRIS observation")])
    rejected=save_rows(fixture,"invalid.jsonl",[
        synthetic("mpris","fixture-mpris",1700000000003,40,"Valid row in bad import"),
        synthetic("gsmtc","Firefox",1700000000004,45,"Excluded browser-player row"),
    ])
    files={p.name:sha256(p.read_bytes()).hexdigest() for p in (initial,next_file,rejected)}
    with webdriver.Firefox(options=opts,service=Service(
        executable_path=os.environ["GECKODRIVER"],service_args=["--allow-system-access"],
    )) as driver:
        assert driver.capabilities["browserVersion"]==os.environ["E2_EXPECTED_FIREFOX_VERSION"]
        assert driver.install_addon(str(ARCHIVE),temporary=True)==ADDON_ID
        wait=WebDriverWait(driver,15)

        def open_tab(route):
            previous=set(driver.window_handles)
            driver.set_context("chrome")
            try:
                target=driver.execute_script("""
                  const {ExtensionParent}=ChromeUtils.importESModule('resource://gre/modules/ExtensionParent.sys.mjs');
                  const extension=ExtensionParent.GlobalManager.getExtension(arguments[0]);
                  if(!extension?.temporarilyInstalled)throw new Error('Disposable installation required');
                  const target=new URL('options.html'+arguments[1],extension.baseURI.spec).href;
                  gBrowser.selectedTab=gBrowser.addTab(target,{
                    triggeringPrincipal:Services.scriptSecurityManager.getSystemPrincipal()});
                  return target;
                """,ADDON_ID,route)
            finally:
                driver.set_context("content")
            handle=wait.until(lambda d: next(iter(set(d.window_handles)-previous),False))
            driver.switch_to.window(handle)
            wait.until(lambda d:d.current_url==target)
            return handle

        def visible(xpath):
            return wait.until(lambda d:next((e for e in d.find_elements(By.XPATH,xpath)
                if e.is_displayed()),False))

        def button(text):
            return visible("//button[normalize-space()="+json.dumps(text,ensure_ascii=False)+"]")

        def say(text):
            return visible("//*[self::p or self::strong][normalize-space()="+json.dumps(text,ensure_ascii=False)+"]")

        def panel():
            visible("//summary[normalize-space()='Native media observations · platform pilot']").send_keys(Keys.ENTER)

        def choose(path):
            visible("//label[starts-with(normalize-space(),'Native media JSONL file')]/input").send_keys(str(path))

        def snapshot():
            state=driver.execute_async_script("""
              const done=arguments[arguments.length-1];
              (async()=>{
                const [values,rights,scripts]=await Promise.all([
                  browser.storage.local.get('imports:native-media:v1'),
                  browser.permissions.getAll(),browser.scripting.getRegisteredContentScripts()]);
                const db=await new Promise((resolve,reject)=>{
                  const r=indexedDB.open('omniscrobbler-ledger');
                  r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);
                });
                try {
                  const ledger=await new Promise((resolve,reject)=>{
                    const t=db.transaction(['events','sessions','queue','receipts']);
                    const reads=['events','sessions','queue','receipts'].map((key,i)=>
                      i===0?t.objectStore(key).getAll():t.objectStore(key).count());
                    t.oncomplete=()=>resolve(reads.map(r=>r.result));t.onabort=()=>reject(t.error);
                  });
                  return {rows:values['imports:native-media:v1']??[],origins:rights.origins,
                    scripts:scripts.length,ledger};
                }finally{db.close();}
              })().then(done,()=>done(null));
            """)
            assert state is not None, "Installed extension could not read its observations and ledger"
            return state

        def confirm_clear():
            button("Clear native observations…").send_keys(Keys.ENTER)
            dialog=wait.until(conditions.alert_is_present())
            assert "The original file remains unchanged." in dialog.text
            dialog.accept()

        open_tab("#history")
        verify_served_package(driver,STAMP["files"])
        button("Add manual entry").send_keys(Keys.ENTER)
        wait.until(lambda d:d.find_element(By.CSS_SELECTOR,'[aria-label="Manual title"]')).send_keys(MANUAL_TITLE)
        button("Save manual entry").send_keys(Keys.ENTER)
        say("Manual entry saved locally.")
        history=snapshot()["ledger"]
        assert len(history[0])==1 and history[0][0]["state"]["rawTitle"]==MANUAL_TITLE
        assert history[1:]==[0,0,0]
        a=open_tab("#journal")
        panel()
        say("0 native observations")
        choose(rejected)
        say("Invalid file, identity conflict or storage limit.")
        assert snapshot()["rows"]==[] and not driver.find_elements(
            By.XPATH,"//button[normalize-space()='Import native observations']")
        choose(initial)
        say("2 new of 2 observations")
        assert snapshot()["rows"]==[], "Preview wrote observations"
        button("Import native observations").send_keys(Keys.ENTER)
        say("2 observations imported.")
        stored=snapshot()["rows"]
        assert len(stored)==2 and {r["source"] for r in stored}=={"mpris","gsmtc"}
        assert all(set(row)==EXPECTED_FIELDS for row in stored)
        assert not driver.find_elements(By.CSS_SELECTOR,"not-a-tag")
        driver.refresh()
        panel()
        say("2 native observations")
        choose(initial)
        say("0 new of 2 observations")
        assert not button("Import native observations").is_enabled()
        b=open_tab("#journal")
        panel()
        say("2 native observations")
        driver.switch_to.window(a)
        choose(next_file)
        say("1 new of 1 observations")
        button("Import native observations").send_keys(Keys.ENTER)
        say("3 native observations")
        fresh=snapshot()["rows"]
        assert len(fresh)==3
        driver.switch_to.window(b)
        say("2 native observations")
        confirm_clear()
        def clear_result(_):
            view=driver.find_element(By.TAG_NAME,"body").text
            return "refused" if "Native observations changed." in view else (
                   "discarded" if "Local native observations cleared." in view else False)
        result=wait.until(clear_result)
        assert result=="refused" and snapshot()["rows"]==fresh, (
            "A stale Clear confirmation deleted observations imported in the other tab")
        say("3 native observations")
        # A stages a valid, new fourth input while B clears the three reviewed rows.
        following=save_rows(fixture,"following.jsonl",[
            synthetic("mpris","fixture-mpris",1700000000004,50,"Uncommitted import preview")])
        driver.switch_to.window(a)
        choose(following)
        say("1 new of 1 observations")
        driver.switch_to.window(b)
        confirm_clear()
        say("Local native observations cleared.")
        driver.switch_to.window(a)
        button("Import native observations").send_keys(Keys.ENTER)
        say("Native observations changed. Choose the file again before importing.")
        untouched=snapshot()
        assert untouched=={"rows":[],"origins":[],"scripts":0,"ledger":history}
        assert not driver.find_elements(By.XPATH,"//button[normalize-space()='Import native observations']")
        choose(following)
        say("1 new of 1 observations")
        button("Import native observations").send_keys(Keys.ENTER)
        say("1 observations imported.")
        replay=snapshot()
        assert len(replay["rows"])==1 and replay["rows"][0]["title"]=="Uncommitted import preview"
        assert {k:v for k,v in replay.items() if k!="rows"}=={"origins":[],"scripts":0,"ledger":history}
        assert {p.name:sha256(p.read_bytes()).hexdigest() for p in (initial,next_file,rejected)}==files
        verify_served_package(driver,STAMP["files"])
        assert verify_archive(ARCHIVE,STAMP,PACKAGE["sha"])==PACKAGE
        with Path(os.environ["E2_FIREFOX_RELEASE_REPORT"]).open("x") as out:
            json.dump({"schema":1,"status":"PASS","scope":"exact-firefox-zip-synthetic-native-observation-file",
                **PACKAGE,"browserVersion":driver.capabilities["browserVersion"],
                "sourceFixtures":["mpris","gsmtc"],"previewWrote":False,"invalidMixedRejected":True,
                "duplicatesDisabled":True,"unreviewedClearRejected":True,"staleImportRejected":True,
                "freshReviewCommitted":True,"sourceFilesUnchanged":True,"manualHistoryUnchanged":True,
                "trackingScripts":0,"hostGrants":0,"queueRows":0,"deliveryReceipts":0},out,indent=2)
            out.write("\n")
        print("PASS exact installed Firefox native observation import: mixed-source synthetic files, "
              "dedup/invalid controls, both stale operations rejected, own History retained, no delivery")
