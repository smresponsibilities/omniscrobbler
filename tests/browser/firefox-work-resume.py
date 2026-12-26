"""Exercise cross-tab book and audiobook resume changes in the exact installed Firefox ZIP."""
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

archive = Path(os.environ["E2_FIREFOX_RELEASE_ARCHIVE"]).resolve(strict=True)
stamp = json.loads(Path(os.environ["E2_BUILD_STAMP"]).read_text())
proof = verify_archive(archive, stamp, os.environ["E2_RELEASE_SOURCE_SHA"])
opts = Options()
opts.binary_location = os.environ["FIREFOX_BINARY"]
opts.add_argument("-headless")
opts.set_preference("network.proxy.type", 1)
opts.set_preference("network.proxy.no_proxies_on", "")
for scheme in ("http", "ssl"):
    opts.set_preference(f"network.proxy.{scheme}", "127.0.0.1")
    opts.set_preference(f"network.proxy.{scheme}_port", 1)

with webdriver.Firefox(options=opts, service=Service(
    executable_path=os.environ["GECKODRIVER"], service_args=["--allow-system-access"],
)) as driver:
    version = driver.capabilities["browserVersion"]
    assert version == os.environ["E2_EXPECTED_FIREFOX_VERSION"]
    assert driver.install_addon(str(archive), temporary=True) == ADDON_ID
    wait = WebDriverWait(driver, 15)

    def open_journal():
        previous = set(driver.window_handles)
        driver.set_context("chrome")
        try:
            target = driver.execute_script("""
              const {ExtensionParent}=ChromeUtils.importESModule('resource://gre/modules/ExtensionParent.sys.mjs');
              const addon=ExtensionParent.GlobalManager.getExtension(arguments[0]);
              if(!addon?.temporarilyInstalled)throw new Error('Disposable installation required');
              const target=new URL('options.html#journal',addon.baseURI.spec).href;
              gBrowser.selectedTab=gBrowser.addTab(target,{
                triggeringPrincipal:Services.scriptSecurityManager.getSystemPrincipal()});
              return target;
            """, ADDON_ID)
        finally:
            driver.set_context("content")
        handle = wait.until(lambda d: next(iter(set(d.window_handles) - previous), False))
        driver.switch_to.window(handle)
        wait.until(lambda d: d.current_url == target)
        return handle

    def visible(xpath):
        return wait.until(lambda d: next((e for e in d.find_elements(By.XPATH, xpath)
                                          if e.is_displayed() and e.is_enabled()), False))

    def field(label, tag="input"):
        return visible(f"//label[{tag}][normalize-space(text()[1])={json.dumps(label)}]/{tag}")

    def button(label):
        return visible("//button[normalize-space()=" + json.dumps(label) + "]")

    def say(content):
        return visible("//*[self::p or self::span][normalize-space()=" + json.dumps(content) + "]")

    def replace(label, value):
        entry = field(label)
        entry.send_keys(Keys.CONTROL + "a")
        entry.send_keys(str(value))

    def rows():
        return driver.execute_async_script("""
          const done=arguments[arguments.length-1];
          browser.storage.local.get('journal:v1').then(values=>{
            const data=values['journal:v1']??{};
            done((data.readingBookmarks??[]).map(r=>[r.unit,r.position]).sort());
          },()=>done(null));
        """)

    def require_rows(expected, message):
        assert rows() == sorted(expected), message

    def save_page(page):
        replace("Position", page)
        button("Save reading bookmark").send_keys(Keys.ENTER)
        say("Manual bookmark saved.")
        wait.until(lambda _: ["page", page] in (rows() or []))

    def save_audio(chapter, seconds):
        replace("Chapter number", chapter)
        replace("Resume position (seconds, optional)", seconds)
        button("Save audiobook bookmark").send_keys(Keys.ENTER)
        say("Audiobook bookmark saved.")
        wait.until(lambda _: ["chapter", chapter] in (rows() or []) and ["seconds", seconds] in rows())

    def resume():
        visible("//summary[normalize-space()='Resume this work']").send_keys(Keys.ENTER)
        field("Position")

    a = open_journal()
    verify_served_package(driver, stamp["files"])
    field("Title").send_keys("Resume boundary fixture")
    Select(field("Category", "select")).select_by_value("book")
    button("Add work").send_keys(Keys.ENTER)
    works = visible("//select[@aria-label='Select work']")
    wait.until(lambda _: any(o.text == "Resume boundary fixture · book" for o in Select(works).options))
    Select(works).select_by_visible_text("Resume boundary fixture · book")
    for label, kind in [("Fixture print", "print"), ("Fixture audio", "audiobook")]:
        field("Edition label").send_keys(label)
        Select(field("Format", "select")).select_by_value(kind)
        button("Add edition").send_keys(Keys.ENTER)
        say("Edition saved locally.")
        wait.until(lambda d: label in d.find_element(By.TAG_NAME, "body").text)
    resume()
    Select(field("Bookmark edition", "select")).select_by_visible_text("Fixture print · print")
    save_page(3)
    save_audio(2, 120)

    b = open_journal()
    Select(visible("//select[@aria-label='Select work']")).select_by_visible_text("Resume boundary fixture · book")
    resume()
    # A drafts an edit on the old value. B saves a newer position before A submits.
    driver.switch_to.window(a)
    visible("//p[contains(normalize-space(),'Fixture print · page')]/following-sibling::div[1]"
            "//button[normalize-space()='Edit bookmark']").send_keys(Keys.ENTER)
    replace("Position", 8)
    driver.switch_to.window(b)
    visible("//p[contains(normalize-space(),'Fixture print · page')]/following-sibling::div[1]"
            "//button[normalize-space()='Edit bookmark']").send_keys(Keys.ENTER)
    save_page(17)
    driver.switch_to.window(a)
    button("Save reading bookmark").send_keys(Keys.ENTER)
    wait.until(lambda _: button("Save reading bookmark").is_enabled())
    require_rows([["page",17],["chapter",2],["seconds",120]],
                 "Stale reading edit overwrote newer page 17 from another Options tab")
    say("Bookmark changed in another tab. Review the current position before trying again.")

    # Explicitly review the refreshed row; a fresh edit is not blocked.
    visible("//p[contains(normalize-space(),'Fixture print · page')]/following-sibling::div[1]"
            "//button[normalize-space()='Edit bookmark']").send_keys(Keys.ENTER)
    save_page(19)
    button("Undo bookmark edit").send_keys(Keys.ENTER)
    say("Bookmark restored.")
    require_rows([["page",17],["chapter",2],["seconds",120]],
                 "Fresh reading Undo did not restore the exact prior progress")
    save_page(19)
    driver.switch_to.window(b)
    visible("//p[contains(normalize-space(),'Fixture print · page')]/following-sibling::div[1]"
            "//button[normalize-space()='Edit bookmark']").send_keys(Keys.ENTER)
    save_page(21)
    driver.switch_to.window(a)
    button("Undo bookmark edit").send_keys(Keys.ENTER)
    say("Bookmark changed in another tab. Review the current position before trying again.")
    require_rows([["page",21],["chapter",2],["seconds",120]],
                 "Undo of an older reading edit erased the newer reading position")

    save_audio(3, 135)
    driver.switch_to.window(b)
    save_audio(4, 240)
    driver.switch_to.window(a)
    button("Undo bookmark change").send_keys(Keys.ENTER)
    say("Bookmark changed in another tab. Review the current position before trying again.")
    require_rows([["page",21],["chapter",4],["seconds",240]],
                 "Stale audiobook Undo restored old chapter/seconds over newer pair")
    # A still holds that previous form; a deliberate, refreshed edit remains possible.
    save_audio(5, 300)
    button("Undo bookmark change").send_keys(Keys.ENTER)
    say("Audiobook bookmark restored.")
    require_rows([["page",21],["chapter",4],["seconds",240]],
                 "Current Undo failed to restore the exact previous audiobook pair")

    driver.refresh()
    Select(visible("//select[@aria-label='Select work']")).select_by_visible_text("Resume boundary fixture · book")
    resume()
    for label in ("Fixture print · page 21", "Fixture audio · chapter 4", "Fixture audio · seconds 240"):
        visible("//p[contains(normalize-space()," + json.dumps(label,ensure_ascii=False) + ")]")
    controls = driver.execute_async_script("""
      const done=arguments[arguments.length-1];
      (async()=>{
        const [stored,grants,scripts]=await Promise.all([
          browser.storage.local.get('journal:v1'),browser.permissions.getAll(),
          browser.scripting.getRegisteredContentScripts()]);
        const db=await new Promise((resolve,reject)=>{
          const r=indexedDB.open('omniscrobbler-ledger');
          r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);
        });
        try {
          const counts=await new Promise((resolve,reject)=>{
            const names=['events','sessions','queue','receipts'],tx=db.transaction(names);
            const reads=names.map(name=>tx.objectStore(name).count());
            tx.oncomplete=()=>resolve(reads.map(r=>r.result));tx.onabort=()=>reject(tx.error);
          });
          return {journalOccurrences:stored['journal:v1'].occurrences.length,
            hostGrants:grants.origins.length,trackingScripts:scripts.length,captureRows:counts[0],
            captureSessions:counts[1],queueRows:counts[2],deliveryReceipts:counts[3]};
        } finally {db.close()}
      })().then(done,()=>done(null));
    """)
    assert controls and len(controls) == 7 and all(value == 0 for value in controls.values())
    verify_served_package(driver, stamp["files"])
    assert verify_archive(archive, stamp, proof["sha"]) == proof
    result = {"schema":1, "status":"PASS", "scope":"exact-firefox-zip-local-journal",
              **proof, "browserVersion":version,
              "staleReadingEditRejected":True, "staleReadingUndoRejected":True,
              "freshReadingUndoRestoredPosition":True, "staleCoupledAudioUndoRejected":True,
              "freshUndoRestoredExactPair":True,
              "durableReload":True, **controls}
    with Path(os.environ["E2_FIREFOX_RELEASE_REPORT"]).open("x") as out:
        json.dump(result, out, indent=2)
        out.write("\n")
    print(json.dumps(result, sort_keys=True))
