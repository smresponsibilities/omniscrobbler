"""Real Firefox temporary add-on smoke and local capture (no provider network)."""
import json
import os
import tempfile
from pathlib import Path
from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service
from selenium.webdriver.support.ui import WebDriverWait

ADDON = "omniscrobbler@shivammahajan.com"
UUID = "7ecfca80-529c-41f9-a21e-305a1718f052"
ORIGIN = "http://127.0.0.1:18765"
PATTERN = "http://127.0.0.1/*"
download_dir = tempfile.TemporaryDirectory(prefix='cs101-firefox-')
options = Options()
options.add_argument("-headless")
options.set_preference("extensions.webextensions.uuids", json.dumps({ADDON: UUID}))
options.set_preference("network.proxy.type", 1)
options.set_preference("network.proxy.http", "127.0.0.1")
options.set_preference("network.proxy.http_port", 1)
options.set_preference("network.proxy.ssl", "127.0.0.1")
options.set_preference("network.proxy.ssl_port", 1)
options.set_preference("network.proxy.no_proxies_on", "127.0.0.1, localhost")
options.set_preference("media.autoplay.default", 0)
options.set_preference("browser.download.folderList", 2)
options.set_preference("browser.download.dir", download_dir.name)
options.set_preference("browser.download.useDownloadDir", True)
options.set_preference("browser.helperApps.neverAsk.saveToDisk", "application/json,application/octet-stream,text/csv")
options.set_preference("browser.download.alwaysOpenPanel", False)
options.set_preference("browser.download.always_ask_before_handling_new_types", False)
if os.environ.get("FIREFOX_BINARY"):
    options.binary_location = os.environ["FIREFOX_BINARY"]
service = Service(service_args=["--allow-system-access"], log_output="geckodriver-e2.log")
driver = webdriver.Firefox(options=options, service=service)
driver.set_script_timeout(25)
wait = WebDriverWait(driver, 35)
base = f"moz-extension://{UUID}"
def script(source, *args):
    result = driver.execute_async_script(
        "const done=arguments[arguments.length-1];"
        "Promise.resolve().then(async()=>{" + source + "}).then(value=>done({value}),error=>done({error:String(error)}));",
        *args,
    )
    if "error" in result:
        raise AssertionError(result["error"])
    return result.get("value")

def snapshot():
    return script("""
      const db=await new Promise((resolve,reject)=>{const req=indexedDB.open('omniscrobbler-ledger');req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});
      try{return await new Promise((resolve,reject)=>{
        const tx=db.transaction(['events','sessions','meta']);
        const reads=Object.fromEntries(['events','sessions','meta'].map(name=>[name,tx.objectStore(name).getAll()]));
        tx.oncomplete=()=>resolve(Object.fromEntries(Object.entries(reads).map(([name,req])=>[name,req.result])));
        tx.onabort=()=>reject(tx.error);
      });}finally{db.close();}
    """)

try:
    print("FIREFOX", driver.capabilities.get("browserVersion"), flush=True)
    addon = driver.install_addon(str(Path(".output/firefox-mv3").resolve()), temporary=True)
    assert addon == ADDON, addon
    driver.get(base + "/options.html#history")
    wait.until(lambda d: "No scrobbles yet." in d.find_element(By.TAG_NAME, "body").text)
    # The empty-history placeholder can render before onMount finishes. Do not
    # create a database from the test before the application initializes it.
    wait.until(lambda d: script("return (await indexedDB.databases()).some(db=>db.name==='omniscrobbler-ledger');"))
    wait.until(lambda d: any(row["key"] == "migrationVersion" and row["value"] == 1 for row in snapshot()["meta"]))
    assert script("return await browser.runtime.sendMessage({type:'sync-now'});") is None
    print("PASS FIREFOX temporary install, real options boot, background message and authoritative IDB", flush=True)
    # Privileged disposable-profile setup, not native dialog automation. The actual grant
    # is checked via the public extension API before the app's real Add site UI is used.
    driver.set_context("chrome")
    try:
        result = driver.execute_async_script("""
          const done=arguments[arguments.length-1];
          (async()=>{
            const {ExtensionPermissions}=ChromeUtils.importESModule('resource://gre/modules/ExtensionPermissions.sys.mjs');
            const {ExtensionParent}=ChromeUtils.importESModule('resource://gre/modules/ExtensionParent.sys.mjs');
            const extension=ExtensionParent.GlobalManager.getExtension(arguments[0]);
            if(!extension)throw Error('temporary addon not running');
            await ExtensionPermissions.add(arguments[0],{permissions:[],origins:[arguments[1]],data_collection:[]},extension);
          })().then(()=>done({ok:true}),error=>done({error:String(error)}));
        """, ADDON, PATTERN)
        assert result.get("ok"), result
    finally:
        driver.set_context("content")
    assert script("return await browser.permissions.contains({origins:['http://127.0.0.1/*']});")
    script("await browser.storage.local.set({settings:{thresholds:{minDurationSeconds:5,videoThreshold:0.5}}});")
    driver.get(base + "/options.html#sites")
    wait.until(lambda d: d.find_element(By.CSS_SELECTOR, "input[aria-label='Custom site URL or pattern']")).send_keys(PATTERN)
    driver.find_element(By.XPATH, "//button[normalize-space()='Add site']").click()
    wait.until(lambda d: script("return (await browser.scripting.getRegisteredContentScripts()).some(row=>row.id==='http://127.0.0.1/*');"))
    history = driver.current_window_handle
    driver.switch_to.new_window("tab")
    media = driver.current_window_handle
    driver.get(ORIGIN + "/deliver")
    driver.find_element(By.ID, "play").click()
    wait.until(lambda d: d.execute_script("return document.querySelector('video').currentTime >= 14"))
    driver.switch_to.window(history)
    driver.get(base + "/options.html#history")
    wait.until(lambda d: "Fixture Delivery Film" in d.find_element(By.TAG_NAME, "body").text)
    state = snapshot()
    rows = [row for row in state["events"] if row["state"]["rawTitle"] == "Fixture Delivery Film"]
    assert len(rows) == 1 and rows[0]["status"] == "pending", rows
    assert any(session.get("occurrenceId") == rows[0]["id"] and session.get("watchedSeconds", 0) > 0 for session in state["sessions"])
    driver.refresh()
    wait.until(lambda d: "Fixture Delivery Film" in d.find_element(By.TAG_NAME, "body").text)
    assert len([row for row in snapshot()["events"] if row["id"] == rows[0]["id"]]) == 1
    print("PASS FIREFOX actual local media capture, durable checkpoint, History render/reload", flush=True)
    print("E2 FIREFOX SUMMARY 2/2; native prompt and provider-consent delivery not certified", flush=True)
    # CS-101: real file download and Stats view, not a mocked DOM anchor.
    driver.switch_to.window(media)
    driver.close()
    driver.switch_to.window(history)
    driver.get(base + "/options.html#preferences")
    driver.set_script_timeout(120)
    total = script("return await " + Path("tests/browser/cs101-seed.js").read_text())
    assert total > 25000
    export_button = wait.until(lambda d: d.find_element(By.XPATH, "//button[normalize-space()='Export as JSON']"))
    export_button.click()
    wait.until(lambda d: d.find_element(By.XPATH, "//button[normalize-space()='Cancel export']")).click()
    wait.until(lambda d: "Export cancelled. No completed export was published." in d.find_element(By.TAG_NAME, "body").text)
    assert not list(Path(download_dir.name).glob("scrobbles-*.json"))
    driver.find_element(By.XPATH, "//button[normalize-space()='Export as JSON']").click()
    def completed_download(_driver):
        files = list(Path(download_dir.name).glob("scrobbles-*.json"))
        if len(files) != 1 or list(Path(download_dir.name).glob("*.part")):
            return False
        try:
            content = files[0].read_text(encoding="utf-8")
            data = json.loads(content)
            return (content, data)
        except (ValueError, OSError):
            return False
    content, archive = WebDriverWait(driver, 180).until(completed_download)
    assert archive["manifest"]["occurrenceCount"] == total
    assert len(archive["occurrences"]) == total
    assert sum(row["id"].startswith("cs101-") for row in archive["occurrences"]) == 25001
    assert "PRIVATE_QUERY" not in content and "PRIVATE_FRAGMENT" not in content
    driver.get(base + "/options.html#stats")
    WebDriverWait(driver, 180).until(lambda d: d.find_elements(By.CSS_SELECTOR, ".tiles .value")[0].text == str(total))
    assert driver.find_elements(By.CSS_SELECTOR, ".tiles .value")[2].text == "25001"
    print("PASS CS-101 FIREFOX real export download, cancellation and exact Stats total", total, flush=True)
finally:
    driver.quit()
    download_dir.cleanup()
