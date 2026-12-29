"""Recover a near-cap native Journal download in another exact installed Firefox profile."""
from contextlib import contextmanager
from copy import deepcopy
import json
import os
from pathlib import Path
import tempfile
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
RESTORE = "//details[summary[normalize-space()='Import or restore journal data']]"
STORAGE_LIMIT = 1024 * 1024
QUIET = {"grants": [], "scripts": 0, "history": 0, "sessions": 0, "queue": 0, "receipts": 0}


def encoded(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode()


def make_journal():
    works = [
        {"id": str(UUID(int=i + 1)), "title": f"Synthetic recovery work {i}", "category": "book",
         "creator": "", "edition": "", "status": "planned", "note": "fixture-µ" * 110}
        for i in range(310)
    ]
    editions = [
        {"id": str(UUID(int=501)), "workId": works[0]["id"],
         "label": "Owned print fixture", "format": "print"},
        {"id": str(UUID(int=502)), "workId": works[1]["id"],
         "label": "Other print fixture", "format": "print"},
    ]
    result = {"version": 1, "works": works, "editions": editions, "occurrences": [], "edges": []}
    size = len(encoded(result))
    n = 0
    while True:
        row = {"id": str(UUID(int=6000+n)), "workId": works[0]["id"], "editionId": editions[0]["id"],
               "date": "2026-12-01", "minutes": n % 60, "completed": False,
               "provenance": "self-reported"}
        delta = len(encoded(row)) + bool(n)
        if size + delta > STORAGE_LIMIT - 256:
            break
        result["occurrences"].append(row)
        size += delta
        n += 1
    assert 1000 < n < 5000 and STORAGE_LIMIT - 512 < len(encoded(result)) <= STORAGE_LIMIT
    return result


def wait(driver, condition, reason=""):
    return WebDriverWait(driver, 15).until(condition, reason)


def read(driver):
    value = driver.execute_async_script("""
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
              scripts:scripts.length,history:reads[0].result,sessions:reads[1].result,
              queue:reads[2].result,receipts:reads[3].result});
            tx.onabort=()=>no(tx.error);
          });
        } finally { db.close(); }
      })().then(done,()=>done({failed:true}));
    """)
    if value is None:
        return None
    journal = value.pop("journal")
    assert value == QUIET, value
    return {"data": journal}


def open_journal(driver):
    before = set(driver.window_handles)
    driver.set_context("chrome")
    try:
        target=driver.execute_script("""
          const {ExtensionParent}=ChromeUtils.importESModule('resource://gre/modules/ExtensionParent.sys.mjs');
          const extension=ExtensionParent.GlobalManager.getExtension(arguments[0]);
          if (!extension?.temporarilyInstalled) throw new Error('Expected disposable exact install');
          const url=new URL('options.html#journal',extension.baseURI.spec).href;
          gBrowser.selectedTab=gBrowser.addTab(url,{
            triggeringPrincipal:Services.scriptSecurityManager.getSystemPrincipal()});
          return url;
        """, ADDON_ID)
    finally:
        driver.set_context("content")
    driver.switch_to.window(wait(driver, lambda d: next(iter(set(d.window_handles)-before), False)))
    wait(driver, lambda d: d.current_url == target)
    wait(driver, lambda d: d.find_element(By.XPATH, "//h2[starts-with(normalize-space(),'Private journal')]").is_displayed(), "Journal app heading")
    return driver.current_window_handle


def enabled(driver, xpath):
    return wait(driver, lambda d: next((e for e in d.find_elements(By.XPATH,xpath)
        if e.is_displayed() and e.is_enabled()), False), xpath)


def press(driver, label, scope=""):
    enabled(driver, scope+"//button[normalize-space()="+json.dumps(label)+"]").send_keys(Keys.ENTER)


def seen(driver, snippet, scope=""):
    wait(driver, lambda d: snippet in (
        d.find_element(By.XPATH,scope) if scope else d.find_element(By.TAG_NAME,"body")
    ).text, snippet)


def upload(driver, path):
    wait(driver, lambda d: d.find_element(By.XPATH,
        RESTORE+"//label[starts-with(normalize-space(),'Journal JSON file')]//input")).send_keys(str(path))


def open_restore(driver):
    enabled(driver,RESTORE+"/summary").send_keys(Keys.ENTER)


def confirm(driver, approve, expected):
    prompt = wait(driver, lambda d: d.switch_to.alert)
    assert prompt.text == expected
    prompt.accept() if approve else prompt.dismiss()


@contextmanager
def installed(root):
    downloads=root/"downloads"
    downloads.mkdir(parents=True)
    opts=Options()
    opts.binary_location=os.environ["FIREFOX_BINARY"]
    opts.add_argument("-headless")
    # Deliberately no network service, grants, test provider or live account.
    opts.set_preference("network.proxy.type",1)
    opts.set_preference("network.proxy.no_proxies_on","")
    opts.set_preference("network.proxy.failover_direct",False)
    for scheme in ("http","ssl"):
        opts.set_preference("network.proxy."+scheme,"127.0.0.1")
        opts.set_preference("network.proxy."+scheme+"_port",1)
    opts.set_preference("browser.download.folderList",2)
    opts.set_preference("browser.download.dir",str(downloads))
    opts.set_preference("browser.download.useDownloadDir",True)
    opts.set_preference("browser.download.alwaysOpenPanel",False)
    opts.set_preference("browser.download.always_ask_before_handling_new_types",False)
    opts.set_preference("browser.helperApps.neverAsk.saveToDisk","application/json")
    with webdriver.Firefox(options=opts,service=Service(executable_path=os.environ["GECKODRIVER"],
            service_args=["--allow-system-access"])) as driver:
        assert driver.capabilities["browserVersion"]==os.environ["E2_EXPECTED_FIREFOX_VERSION"]
        assert driver.install_addon(str(ARCHIVE),temporary=True)==ADDON_ID
        open_journal(driver)
        verify_served_package(driver,STAMP["files"])
        wait(driver, read)
        yield driver, downloads


def download(driver, directory, prior):
    press(driver,"Export JSON")
    def ready(_driver):
        new=set(directory.glob("omniscrobbler-journal*.json"))-prior
        if len(new)!=1 or any(directory.glob("*.part")): return False
        try:
            path=new.pop()
            return path, json.loads(path.read_text())
        except (ValueError, OSError):
            return False
    return wait(driver,ready,"An actual complete Journal JSON download")


with tempfile.TemporaryDirectory(prefix="omni-journal-roundtrip-") as directory:
    root=Path(directory)
    source=make_journal()
    with installed(root/"source") as (driver,downloads):
        # Seed a large, valid synthetic predecessor. The file below must come from the actual user-facing download.
        ok=driver.execute_async_script("""
          const [value,done]=arguments;
          browser.storage.local.set({'journal:v1':value}).then(()=>done(true),()=>done(false));
        """, source)
        assert ok
        driver.refresh()
        wait(driver, lambda d: d.find_element(By.XPATH, "//h2[normalize-space()='Selective export']").is_displayed(), "Native download controls")
        selective_path,selective=download(driver,downloads,set())
        assert len(selective["works"])==len(source["works"]) and not any("note" in row for row in selective["works"])
        assert "occurrences" not in selective and selective["editions"]==source["editions"]
        for label in ("Include private notes","Include dated sessions, identity links,"):
            enabled(driver,"//label[starts-with(normalize-space(),"+json.dumps(label)+")]/input").send_keys(Keys.SPACE)
        full_path,full=download(driver,downloads,{selective_path})
        assert {key:val for key,val in full.items() if key!="provenance"}==source
        assert full["provenance"]=="manual-local-journal"
        wire=full_path.stat().st_size
        assert STORAGE_LIMIT<wire<=2*STORAGE_LIMIT, wire

    with installed(root/"target") as (driver,_downloads):
        winning_tab=driver.current_window_handle
        assert read(driver)=={"data":None}
        open_restore(driver)
        upload(driver,full_path)
        if os.environ.get("E2_REPRO_EXPECT_VALID_EXPORT_REFUSED")=="1":
            seen(driver,"Export exceeds 1 MiB.",RESTORE)
            assert not driver.find_elements(By.XPATH,RESTORE+"//button[normalize-space()='Restore previewed journal']")
            assert read(driver)=={"data":None}
            print(f"REPRO old installed Firefox refused its own {wire}-byte download from a {len(encoded(source))}-byte Journal")
            raise SystemExit(0)
        seen(driver,f"{len(source['works'])} works",RESTORE)
        seen(driver,f"{len(source['occurrences'])} sessions",RESTORE)
        seen(driver,f"{len(source['works'])} private notes",RESTORE)
        assert "fixture-µ" not in driver.find_element(By.XPATH,RESTORE).text
        assert read(driver)=={"data":None}
        action="Restore previewed journal"
        review="Restore these local journal records into the empty journal?"
        press(driver,action,RESTORE)
        confirm(driver,False,review)
        assert read(driver)=={"data":None}

        other_tab=open_journal(driver)
        enabled(driver,"//label[normalize-space()='Title']/input").send_keys("Concurrent private Journal entry")
        press(driver,"Add work")
        seen(driver,"Work saved locally.")
        winner=read(driver)
        assert len(winner["data"]["works"])==1 and winner["data"]["works"][0]["title"]=="Concurrent private Journal entry"
        driver.switch_to.window(winning_tab)
        press(driver,action,RESTORE)
        confirm(driver,True,review)
        seen(driver,"Journal changed; no records restored.",RESTORE)
        assert read(driver)==winner
        driver.switch_to.window(other_tab)
        press(driver,"Delete work")
        prompt=wait(driver, lambda d: d.switch_to.alert)
        assert prompt.text.startswith("Delete this work, its editions")
        prompt.accept()
        seen(driver,"Work deleted.")
        empty=read(driver)
        assert not any(empty["data"].get(key,[]) for key in ("works","occurrences","editions","edges"))

        driver.switch_to.window(winning_tab)
        broken=root/"broken.json"
        broken.write_bytes(encoded({**selective,"occurrences":None}))
        upload(driver,broken)
        seen(driver,"Invalid journal array.",RESTORE)
        assert read(driver)==empty and not driver.find_elements(By.XPATH,
            RESTORE+"//button[normalize-space()='Restore previewed journal']")

        over=deepcopy(full)
        for i in range(5):
            over["works"].append({**over["works"][0],"id":str(UUID(int=900+i)),"note":"X"*1999})
        large=root/"excess-stored-payload.json"
        large.write_bytes(encoded(over))
        assert STORAGE_LIMIT<large.stat().st_size<2*STORAGE_LIMIT
        upload(driver,large)
        seen(driver,"Journal storage limit exceeded.",RESTORE)
        assert read(driver)==empty

        upload(driver,full_path)
        seen(driver,f"{len(source['occurrences'])} sessions",RESTORE)
        press(driver,action,RESTORE)
        confirm(driver,True,review)
        seen(driver,"Local journal restored. No provider delivery.",RESTORE)
        assert read(driver)=={"data":source}
        driver.refresh()
        seen(driver,"Owned print fixture")
        assert read(driver)=={"data":source}
        verify_served_package(driver,STAMP["files"])
        assert verify_archive(ARCHIVE,STAMP,PROOF["sha"])==PROOF
        with Path(os.environ["E2_FIREFOX_RELEASE_REPORT"]).open("x") as report:
            json.dump({"schema":1,"status":"PASS","scope":"exact-firefox-zip-local-journal-roundtrip",
                **PROOF,"browserVersion":driver.capabilities["browserVersion"],
                "storedBytes":len(encoded(source)),"archiveFileBytes":wire,
                "restoredWorks":len(source["works"]),"restoredSessions":len(source["occurrences"]),
                "defaultExportOmittedActivityAndNotes":True,"previewReadOnly":True,"cancelReadOnly":True,
                "stalePreviewPreservedNewWork":True,"corruptArrayRejected":True,"oversizeStoredDataRejected":True,
                "notesAndEditionReferencesRestored":True,"identicalAfterReload":True,
                "hostGrants":0,"historyRows":0,"queueRows":0,"deliveryReceipts":0},report,indent=2)
            report.write("\n")
        print(f"PASS exact installed Firefox Journal: {wire}-byte native backup from "
              f"{len(encoded(source))}-byte storage restored {len(source['works'])} works and "
              f"{len(source['occurrences'])} sessions, with exact local privacy and conflict checks")
