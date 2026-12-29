"""Prove cross-tab Library mapping draft and authorization in the actual installed Options UI."""
import json

from selenium.common.exceptions import StaleElementReferenceException
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.support.ui import Select

from firefox_bidi import MainRealm
from firefox_lookup_policy import HOSTS, RELEASE_FIRST
from firefox_package_proof import ADDON_ID


def run(driver, wait, navigate):
    RELEASE_FIRST.set()
    title = "Fixture captured novel"
    panel = "//details[summary[normalize-space()='Link to a canonical Journal work']]"
    navigate("/options.html?fixture=library-link-first#library")
    first = driver.current_window_handle

    def evaluate(source, fragment="#library"):
        realm = MainRealm(driver, fragment)
        try:
            return realm.evaluate(source)
        finally:
            realm.close()

    assert evaluate("""(async()=>{
      const work=(id,title)=>({id,title,category:'book',creator:'Fixture author',edition:'',
        status:'active',note:'Private note '+id});
      await browser.storage.local.set({'journal:v1':{version:1,works:[
        work('book','Fixture Journal book'),work('other','Fixture independent work')],
        editions:[
          {id:'a',workId:'book',label:'First print',format:'print',isbn:'9780306406157'},
          {id:'b',workId:'book',label:'Second print',format:'print'},
          {id:'c',workId:'book',label:'Third print',format:'print'},
        ],edges:[],occurrences:[],libraryLinks:[
          {key:'independent-library-key',kind:'novel',workId:'other'}
        ]}});
      return new Promise((ok,no)=>{
        const opening=indexedDB.open('omniscrobbler-ledger');
        opening.onerror=()=>no(opening.error);
        opening.onsuccess=()=>{
          const db=opening.result, tx=db.transaction(['events'],'readwrite'), now=Date.now();
          tx.objectStore('events').add({
            id:'library-link-fixture',createdAt:now,startedOnly:true,status:'pending',
            delivered:{},attempts:0,state:{connectorId:'ao3',kind:'novel',
              rawTitle:'Fixture captured novel',url:'https://archiveofourown.org/works/941001/chapters/941002',
              progress:0.2,paused:true,capturedAt:now}
          });
          tx.oncomplete=()=>{db.close();ok(true);};
          tx.onabort=()=>{db.close();no(tx.error);};
        };
      });
    })()""") is True
    driver.refresh()

    def state(fragment="#library"):
        return json.loads(evaluate(
            "browser.storage.local.get('journal:v1').then(r=>JSON.stringify(r['journal:v1']))", fragment))

    def captured():
        rows = [row for row in state()["libraryLinks"] if row["key"] != "independent-library-key"]
        assert len(rows) <= 1
        return rows[0] if rows else None

    def activate_panel():
        wait.until(lambda d: d.find_element(
            By.XPATH, f"//button[contains(@class,'title-row') and strong[normalize-space()='{title}']]"
        )).send_keys(Keys.ENTER)
        wait.until(lambda d: d.find_element(By.XPATH, panel+"/summary")).send_keys(Keys.ENTER)
        wait.until(lambda d: d.find_element(By.XPATH, panel+"[@open]"))

    def control(label, enabled=True, scope=panel):
        path = scope + "//button[normalize-space()=" + json.dumps(label) + "]"
        def ready(d):
            try:
                return next((node for node in d.find_elements(By.XPATH,path)
                             if node.is_displayed() and node.is_enabled()==enabled), False)
            except StaleElementReferenceException:
                return False
        return wait.until(ready,(scope,label,enabled))

    def text_in_panel(text):
        wait.until(lambda d: d.execute_script(
            r"return Array.from(document.querySelectorAll('details[open]')).some(n=>n.firstElementChild"
            r"?.textContent.trim()==='Link to a canonical Journal work' && "
            r"n.textContent.replace(/\s+/g,' ').includes(arguments[0]));",text),text)

    def dropdown(prefix):
        return wait.until(lambda d:d.find_element(
            By.XPATH,panel+"//label[starts-with(normalize-space(),"+json.dumps(prefix)+")]/select"))

    def selected(prefix):
        return Select(dropdown(prefix)).first_selected_option.get_property("value")

    def pick(edition=None):
        if selected("Journal work") != "book":
            Select(dropdown("Journal work")).select_by_value("book")
        if edition is not None:
            Select(dropdown("Specific edition")).select_by_value(edition)

    def save(previous=None):
        control("Save Journal link").send_keys(Keys.ENTER)
        text_in_panel("Linked to Journal locally." + (" Undo is available." if previous else ""))

    activate_panel()
    pick("a")
    assert control("Save Journal link").is_enabled()
    navigate("/options.html?fixture=library-journal-peer#journal")
    journal = driver.current_window_handle
    title_input = wait.until(lambda d: d.find_element(By.XPATH, "//label[starts-with(normalize-space(),'Title')]/input"))
    title_input.send_keys("Fixture unrelated new work")
    Select(driver.find_element(By.XPATH,
        "//label[starts-with(normalize-space(),'Category')]/select")).select_by_value("book")
    control("Add work",scope="").send_keys(Keys.ENTER)
    wait.until(lambda _:any(row["title"]=="Fixture unrelated new work" for row in state("#journal")["works"]))
    driver.switch_to.window(first)
    # Confirm that the real cross-tab storage event reached this form by observing its new option.
    wait.until(lambda d: d.find_element(By.XPATH,panel+"//option[contains(.,'Fixture unrelated new work')]"))
    assert selected("Journal work")=="book" and selected("Specific edition")=="a" and captured() is None, (
        "An unrelated Journal update discarded the unsaved work and edition")
    save()
    assert captured()["editionId"]=="a"

    navigate("/options.html?fixture=library-link-peer#library")
    peer = driver.current_window_handle
    activate_panel()
    text_in_panel("Linked edition: First print")
    driver.switch_to.window(first)
    pick("b")
    driver.switch_to.window(peer)
    pick("c")
    save(previous="a")
    driver.switch_to.window(first)
    text_in_panel("Linked edition: Third print")
    control("Save Journal link",enabled=False)
    assert selected("Specific edition")=="b" and captured()["editionId"]=="c"
    control("Review link changes").send_keys(Keys.ENTER)
    text_in_panel("Nothing was saved.")
    assert captured()["editionId"]=="c"
    save(previous="c")
    assert captured()["editionId"]=="b"

    driver.switch_to.window(peer)
    text_in_panel("Linked edition: Second print")
    pick("c")
    save(previous="b")
    driver.switch_to.window(first)
    text_in_panel("Linked edition: Third print")
    control("Undo link change").send_keys(Keys.ENTER)
    text_in_panel("Undo did not change anything.")
    assert captured()["editionId"]=="c"
    pick("a")
    save(previous="c")
    control("Undo link change").send_keys(Keys.ENTER)
    text_in_panel("Library link edit undone.")
    assert captured()["editionId"]=="c"

    def hold(fragment):
        assert evaluate("""new Promise((ok,no)=>{
          navigator.locks.request('omni:storage:journal:v1',()=>new Promise(release=>{
            window.releaseLibraryLock=release; ok(true);
          })).catch(no);
        })""",fragment) is True

    def queued(count, fragment):
        return evaluate("navigator.locks.query().then(r=>r.pending.filter("
                        f"row=>row.name==='omni:storage:journal:v1').length==={count})",fragment)

    def release(fragment):
        assert evaluate("(window.releaseLibraryLock(),true)",fragment) is True

    # Both tabs act against the visible Third print, but the native peer Save gets the lock first.
    driver.switch_to.window(peer)
    text_in_panel("Linked edition: Third print")
    hold("#library")
    pick("a")
    control("Save Journal link").send_keys(Keys.ENTER)
    wait.until(lambda _:queued(1,"#library"))
    driver.switch_to.window(first)
    control("Unlink from Journal").send_keys(Keys.ENTER)
    wait.until(lambda _:queued(2,"#library"))
    driver.switch_to.window(peer)
    release("#library")
    driver.switch_to.window(first)
    text_in_panel("Nothing changed.")
    assert captured()["editionId"]=="a" and selected("Specific edition")=="c"
    control("Unlink from Journal",enabled=False)
    control("Review link changes").send_keys(Keys.ENTER)
    assert captured()["editionId"]=="a"
    control("Unlink from Journal").send_keys(Keys.ENTER)
    text_in_panel("Library link removed.")
    assert captured() is None
    control("Undo unlink").send_keys(Keys.ENTER)
    text_in_panel("Library link restored.")
    assert captured()["editionId"]=="a"

    # Queue a genuine Journal removal before a Save explicitly addressed to that edition.
    driver.switch_to.window(journal)
    Select(wait.until(lambda d:d.find_element(By.CSS_SELECTOR,"select[aria-label='Select work']"))).select_by_value("book")
    second = "//div[preceding-sibling::*[1][self::p and starts-with(normalize-space(),'Second print')]]"
    hold("#journal")
    control("Remove edition",scope=second).send_keys(Keys.ENTER)
    wait.until(lambda _:queued(1,"#journal"))
    driver.switch_to.window(first)
    pick("b")
    control("Save Journal link").send_keys(Keys.ENTER)
    wait.until(lambda _:queued(2,"#library"))
    driver.switch_to.window(journal)
    release("#journal")
    wait.until(lambda _:all(row["id"]!="b" for row in state("#journal")["editions"]))
    driver.switch_to.window(first)
    text_in_panel("Nothing changed.")
    text_in_panel("Choose a replacement explicitly.")
    assert captured()["editionId"]=="a"
    assert selected("Specific edition")=="b"
    assert Select(dropdown("Specific edition")).first_selected_option.text=="Unavailable selected edition"
    control("Save Journal link",enabled=False)
    pick("c")
    save(previous="a")
    assert captured()["editionId"]=="c"

    # Fresh unlink is valid, but Undo must not resurrect the same ID with a new identity.
    control("Unlink from Journal").send_keys(Keys.ENTER)
    text_in_panel("Library link removed.")
    assert captured() is None
    driver.switch_to.window(journal)
    third = "//div[preceding-sibling::*[1][self::p and starts-with(normalize-space(),'Third print')]]"
    control("Edit edition",scope=third).send_keys(Keys.ENTER)
    isbn = wait.until(lambda d:d.find_element(By.XPATH,
        "//label[starts-with(normalize-space(),'ISBN-10 or ISBN-13')]/input"))
    isbn.send_keys("9780140328721")
    control("Update edition",scope="").send_keys(Keys.ENTER)
    wait.until(lambda _:any(row["id"]=="c" and row.get("isbn")=="9780140328721"
                            for row in state("#journal")["editions"]))
    driver.switch_to.window(first)
    control("Undo unlink").send_keys(Keys.ENTER)
    text_in_panel("Undo did not change anything.")
    assert captured() is None
    pick("c")
    save()
    assert captured()["editionId"]=="c" and captured()["workId"]=="book"
    persisted = state()
    assert {"key":"independent-library-key","kind":"novel","workId":"other"} in persisted["libraryLinks"]
    assert next(row for row in persisted["works"] if row["id"]=="book")["note"]=="Private note book"

    driver.set_context("chrome")
    try:
        result = driver.execute_async_script("""
          const done=arguments[arguments.length-1], id=arguments[0];
          (async()=>{
            const {AddonManager}=ChromeUtils.importESModule('resource://gre/modules/AddonManager.sys.mjs');
            const addon=await AddonManager.getAddonByID(id);
            if (!addon?.isActive) throw new Error('Installed add-on inactive');
            await addon.disable();
            const disabled=!addon.isActive;
            await addon.enable();
            return [disabled,addon.isActive];
          })().then(done,error=>done(String(error)));
        """,ADDON_ID)
        assert result==[True,True], result
    finally:
        driver.set_context("content")
    navigate("/options.html?fixture=library-link-restart#library")
    activate_panel()
    text_in_panel("Linked edition: Third print")
    assert selected("Specific edition")=="c" and state()==persisted
    counts = json.loads(evaluate("""new Promise((ok,no)=>{
      const opening=indexedDB.open('omniscrobbler-ledger');
      opening.onerror=()=>no(opening.error);
      opening.onsuccess=()=>{
        const db=opening.result, tx=db.transaction(['events','queue','receipts']);
        const counts=['events','queue','receipts'].map(name=>tx.objectStore(name).count());
        tx.oncomplete=async()=>{
          db.close();
          const permissions=await browser.permissions.getAll();
          ok(JSON.stringify({counts:counts.map(row=>row.result),origins:permissions.origins??[]}));
        };
        tx.onabort=()=>{db.close();no(tx.error);};
      };
    })"""))
    assert counts=={"counts":[1,0,0],"origins":[]} and not HOSTS, (counts,HOSTS)
    print(f"PASS installed Firefox {driver.capabilities['browserVersion']} library-link-review: "
          "independent draft, concurrent edit, queued unlink and edition removal, stale/fresh Undo, "
          "native add-on restart; one seeded local History row and zero provider traffic")
    return {"nativeLibraryAndJournalTabs":True,"unrelatedJournalChangeKeptDraft":True,
            "newerMappingRetainedThroughReview":True,"reviewDidNotWrite":True,
            "staleEditUndoKeptNewerMapping":True,"freshEditUndoRestoredExactMapping":True,
            "nativeQueuedUnlinkRejected":True,"freshUnlinkUndoRestoredExactMapping":True,
            "nativeQueuedEditionDeletionRejected":True,"deletedEditionDraftKept":True,
            "explicitReplacementSaved":True,"repurposedEditionUndoRejected":True,
            "independentLinkAndPrivateNotesIntact":True,"nativeAddonRestart":True,
            "restartMappingAndEditionRetained":True,"ordinaryHistoryRows":1,"noHostGrants":True,
            "closedProxyConnects":0,"providerForwarding":0}
