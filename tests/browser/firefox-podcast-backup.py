"""Native Firefox recovery of an exact package's own near-cap podcast download."""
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
MIB = 1024 * 1024
KEY = "podcast-feeds:v1"
ACTION = "Restore previewed podcast progress"


def encode(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode()


def make_source():
    source = {"version": 1, "feeds": []}
    for index in range(25):
        feed = {"id": str(UUID(int=index + 1)), "url": f"https://feeds.invalid/show-{index}.xml",
                "title": f"Original fixture podcast {index}", "episodes": [], "updatedAt": 1700000001000}
        source["feeds"].append(feed)
        size = len(encode(source))
        for item in range(200):
            episode = {"guid": f"factory-µ-{index}-{item}", "title": f"Original episode {index}-{item}",
                       "positionSeconds": 812, "segments": [{"start": j * 3, "end": j * 3 + 1} for j in range(100)],
                       "finished": True, "finishedAt": 1700000001000, "updatedAt": 1700000001000}
            delta = len(encode(episode)) + bool(item)
            if size + delta > MIB - 256:
                return source
            feed["episodes"].append(episode)
            size += delta
    raise AssertionError("Fixture must approach storage cap")


def portable(source):
    return {"version": 1, "provenance": "local-podcast-progress", "feeds": [
        {"url": f["url"], "title": f["title"], "episodes": [
            {k: e[k] for k in ("guid", "title", "positionSeconds", "segments", "finished")}
            for e in f["episodes"]]} for f in source["feeds"]]}


def wait(driver, verify, reason=""):
    return WebDriverWait(driver, 18).until(verify, reason)


def control(driver, xpath):
    return wait(driver, lambda d: next((e for e in d.find_elements(By.XPATH, xpath)
        if e.is_displayed() and e.is_enabled()), False), xpath)


def press(driver, label):
    control(driver, "//button[normalize-space()="+json.dumps(label)+"]").send_keys(Keys.ENTER)


def seen(driver, text):
    wait(driver, lambda d: text in d.find_element(By.TAG_NAME, "body").text, text)


def panel(driver):
    control(driver, "//details[@data-longform-activity]/summary[starts-with(normalize-space(),'Audio, podcasts')]").send_keys(Keys.ENTER)
    control(driver, "//button[normalize-space()='Export podcast JSON']")


def upload(driver, path):
    control(driver, "//label[starts-with(normalize-space(),'Podcast progress JSON file')]//input").send_keys(str(path))


def decide(driver, approve, *, remove=False):
    prompt = wait(driver, lambda d: d.switch_to.alert)
    if remove:
        assert prompt.text.startswith("Remove this podcast feed"), prompt.text
    else:
        assert prompt.text == "Restore these podcast feeds and progress into the empty podcast store?"
    prompt.accept() if approve else prompt.dismiss()


def state(driver):
    result = driver.execute_async_script("""
      const done=arguments[arguments.length-1];
      (async()=>{
        const [permissions,scripts,stored]=await Promise.all([browser.permissions.getAll(),
          browser.scripting.getRegisteredContentScripts(),
          browser.storage.local.get(['podcast-feeds:v1','podcastTestUnrelated'])]);
        const db=await new Promise((yes,no)=>{
          const r=indexedDB.open('omniscrobbler-ledger');
          r.onsuccess=()=>yes(r.result);r.onerror=()=>no(r.error);
        });
        try {
          return await new Promise((yes,no)=>{
            const names=['events','sessions','queue','receipts'];
            const t=db.transaction(names);
            const queries=names.map(n=>t.objectStore(n).count());
            t.oncomplete=()=>yes({data:stored['podcast-feeds:v1']??null,unrelated:stored.podcastTestUnrelated,
              origins:permissions.origins,scripts:scripts.length,counts:queries.map(q=>q.result)});
            t.onabort=()=>no(t.error);
          });
        } finally { db.close(); }
      })().then(done,()=>done(null));
    """)
    assert result is not None, "Expected readable local ledger"
    assert result.pop("origins") == [] and result.pop("scripts") == 0 and result.pop("counts") == [0,0,0,0]
    assert result.pop("unrelated") == "preserve"
    return {"data":result["data"]}


@contextmanager
def installed(root):
    downloads = root / "downloads"
    downloads.mkdir(parents=True)
    opts = Options()
    opts.binary_location = os.environ["FIREFOX_BINARY"]
    opts.add_argument("-headless")
    for name, value in {
        "network.proxy.type":1, "network.proxy.no_proxies_on":"", "network.proxy.failover_direct":False,
        "network.proxy.http":"127.0.0.1","network.proxy.http_port":1,
        "network.proxy.ssl":"127.0.0.1","network.proxy.ssl_port":1,
        "browser.download.folderList":2,"browser.download.dir":str(downloads),
        "browser.download.useDownloadDir":True,"browser.download.alwaysOpenPanel":False,
        "browser.download.always_ask_before_handling_new_types":False,
        "browser.helperApps.neverAsk.saveToDisk":"application/json",
    }.items():
        opts.set_preference(name,value)
    with webdriver.Firefox(options=opts, service=Service(executable_path=os.environ["GECKODRIVER"],
        service_args=["--allow-system-access"])) as driver:
        assert driver.capabilities["browserVersion"] == os.environ["E2_EXPECTED_FIREFOX_VERSION"]
        assert driver.install_addon(str(ARCHIVE), temporary=True) == ADDON_ID
        driver.set_context("chrome")
        target = driver.execute_script("""
          const {ExtensionParent}=ChromeUtils.importESModule('resource://gre/modules/ExtensionParent.sys.mjs');
          const addon=ExtensionParent.GlobalManager.getExtension(arguments[0]);
          if (!addon?.temporarilyInstalled) throw new Error('Expected disposable exact install');
          const target=addon.baseURI.spec+'options.html#journal';
          gBrowser.selectedTab=gBrowser.addTab(target,{triggeringPrincipal:Services.scriptSecurityManager.getSystemPrincipal()});
          return target;
        """, ADDON_ID)
        driver.set_context("content")
        driver.switch_to.window(wait(driver, lambda d: d.window_handles[-1] if len(d.window_handles)==2 else False))
        wait(driver, lambda d: d.current_url==target)
        verify_served_package(driver, STAMP["files"])
        panel(driver)
        assert driver.execute_async_script("""
          const done=arguments[arguments.length-1];
          browser.storage.local.set({podcastTestUnrelated:'preserve'}).then(()=>done(true),()=>done(false));
        """)
        yield driver, downloads, target


with tempfile.TemporaryDirectory(prefix="omni-native-podcast-backup-") as directory:
    root = Path(directory)
    source = make_source()
    stored_bytes = len(encode(source))
    episodes = sum(len(f["episodes"]) for f in source["feeds"])
    assert MIB - 2800 < stored_bytes < MIB and episodes > 350
    backup = portable(source)
    with installed(root/"source") as (driver, downloads, _):
        assert driver.execute_async_script("""
          const [key,value,done]=arguments;
          browser.storage.local.set({[key]:value}).then(()=>done(true),()=>done(false));
        """, KEY, source)
        seen(driver, "Original fixture podcast 0")
        press(driver, "Export podcast JSON")
        file = downloads / "omniscrobbler-podcast-progress.json"
        def complete(_):
            try:
                return not any(downloads.glob("*.part")) and json.loads(file.read_bytes()) == backup
            except (ValueError, OSError):
                return False
        wait(driver, complete, "Native complete podcast download")
        wire = file.stat().st_size
        assert MIB < wire < 4*MIB, wire
        assert state(driver) == {"data":source}
    with installed(root/"target") as (driver, _, target):
        first = driver.current_window_handle
        assert state(driver) == {"data":None}
        upload(driver,file)
        if os.environ.get("E2_REPRO_EXPECT_VALID_EXPORT_REFUSED") == "1":
            seen(driver,"Podcast progress export exceeds 1 MiB.")
            assert state(driver) == {"data":None}
            assert not driver.find_elements(By.XPATH,"//button[normalize-space()="+json.dumps(ACTION)+"]")
            print(f"REPRO: installed Firefox rejects own {wire}-byte download from {stored_bytes}-byte legal storage")
            raise SystemExit(0)
        seen(driver,f"{episodes} episodes")
        assert state(driver) == {"data":None}
        press(driver,ACTION)
        decide(driver,False)
        assert state(driver) == {"data":None}

        # A different actual Options page can win between Preview and Confirm.
        concurrent = deepcopy(backup)
        concurrent["feeds"] = [{"url":"https://other.invalid/only.xml","title":"New independent fixture feed",
            "episodes":[backup["feeds"][0]["episodes"][0]]}]
        other = root/"other.json"
        other.write_bytes(encode(concurrent))
        driver.switch_to.new_window("tab")
        second = driver.current_window_handle
        driver.get(target)
        panel(driver)
        upload(driver,other)
        seen(driver,"1 feeds · 1 episodes")
        press(driver,ACTION)
        decide(driver,True)
        seen(driver,"New independent fixture feed")
        winner = state(driver)
        assert portable(winner["data"]) == concurrent
        driver.switch_to.window(first)
        press(driver,ACTION)
        decide(driver,True)
        seen(driver,"Podcast store changed; nothing restored.")
        assert state(driver) == winner
        driver.switch_to.window(second)
        press(driver,"Remove podcast feed")
        decide(driver,True,remove=True)
        seen(driver,"Podcast feed removed.")
        driver.switch_to.window(first)
        empty = {"data":{"version":1,"feeds":[]}}
        assert state(driver) == empty

        bad = root/"bad.json"
        bad.write_bytes(encode({**backup,"permission":"<all_urls>"}))
        upload(driver,bad)
        seen(driver,"Invalid podcast progress export.")
        assert state(driver) == empty
        over = deepcopy(backup)
        over["feeds"].append(concurrent["feeds"][0])
        over["feeds"][-1]["episodes"] *= 4
        for index, episode in enumerate(over["feeds"][-1]["episodes"]):
            over["feeds"][-1]["episodes"][index] = {**episode,"guid":str(index)+"x"*900,"title":"y"*450}
        large = root/"stored-too-large.json"
        large.write_bytes(encode(over))
        upload(driver,large)
        seen(driver,"Podcast feed storage limit reached.")
        assert state(driver) == empty
        giant = root/"file-too-large.json"
        giant.write_bytes(b" "*(4*MIB)+b"{}")
        upload(driver,giant)
        seen(driver,"Podcast progress export exceeds 4 MiB.")
        assert state(driver) == empty

        upload(driver,file)
        seen(driver,f"{episodes} episodes")
        press(driver,ACTION)
        decide(driver,True)
        seen(driver,"Podcast progress restored locally. No provider delivery.")
        restored = state(driver)
        assert portable(restored["data"]) == backup
        driver.refresh()
        panel(driver)
        seen(driver,"Original fixture podcast 0")
        assert state(driver) == restored
        verify_served_package(driver,STAMP["files"])
        assert verify_archive(ARCHIVE,STAMP,PROOF["sha"]) == PROOF
        with Path(os.environ["E2_FIREFOX_RELEASE_REPORT"]).open("x") as report:
            json.dump({"schema":1,"status":"PASS","scope":"exact-firefox-zip-local-podcast-roundtrip",
                **PROOF,"browserVersion":driver.capabilities["browserVersion"],
                "storedBytes":stored_bytes,"archiveFileBytes":wire,"restoredFeeds":len(source["feeds"]),
                "restoredEpisodes":episodes,"previewReadOnly":True,"cancelReadOnly":True,
                "stalePreviewPreservedOtherFeed":True,"unexpectedFieldRejected":True,
                "oversizeStoredDataRejected":True,"oversizeFileRejected":True,"portableFieldsExactAfterReload":True,
                "hostGrants":0,"historyRows":0,"queueRows":0,"deliveryReceipts":0},report,indent=2)
            report.write("\n")
        print(f"PASS exact installed Firefox podcast backup: {wire}-byte download from {stored_bytes}-byte "
              f"storage; restored {episodes} complete episodes, including positions, segments and finished state")
