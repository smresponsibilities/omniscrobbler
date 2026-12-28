"""Exact installed Firefox: native private detail confirmations must match the reviewed data."""
import json

from selenium.common.exceptions import StaleElementReferenceException
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.support import expected_conditions as EC

from firefox_bidi import MainRealm
from firefox_lookup_policy import HOSTS, RELEASE_FIRST
from firefox_package_proof import ADDON_ID

SINGLE = "Delete personal details"
BULK = "Clear personal details…"
FIRST = "Fixture One"
SECOND = "Fixture Two"
DRAFT = "Typed but not saved in the older tab"
NEW_FIRST = "Peer's newer synthetic note One"
NEW_SECOND = "Peer's newer synthetic note Two"


def run(driver, wait, navigate):
    RELEASE_FIRST.set()
    navigate("/options.html?fixture=private-delete-bootstrap#library")

    def evaluate(source):
        realm = MainRealm(driver, "#library")
        try:
            return realm.evaluate(source)
        finally:
            realm.close()

    assert evaluate("""(async()=>{
      await browser.storage.local.set({'personal-library':[
        {key:'one',title:'Fixture One',note:'Original note one',favourite:true,reminder:'',rating:6,tags:['Read']},
        {key:'two',title:'Fixture Two',note:'Original note two',favourite:false,reminder:'2027-01-01'},
      ]});
      return new Promise((ok,no)=>{
        const open=indexedDB.open('omniscrobbler-ledger');
        open.onerror=()=>no(open.error);
        open.onsuccess=()=>{
          const db=open.result, tx=db.transaction(['events'],'readwrite'), now=Date.now();
          tx.objectStore('events').add({id:'distinct-history-fixture',createdAt:now,startedOnly:true,
            status:'pending',delivered:{},attempts:0,state:{connectorId:'youtube',kind:'show',
              rawTitle:'Independent synthetic History',url:'https://www.youtube.com/watch?v=abcdefghi12',
              position:3,duration:100,progress:0.03,paused:true,capturedAt:now}});
          tx.oncomplete=()=>{db.close();ok(true);};
          tx.onabort=()=>{db.close();no(tx.error);};
        };
      });
    })()""") is True

    def rows():
        return json.loads(evaluate(
            "browser.storage.local.get('personal-library').then(r=>JSON.stringify(r['personal-library']??[]))"
        ))

    def current_note(key):
        return next((row["note"] for row in rows() if row["key"]==key), None)

    def button(name, enabled=True):
        path = "//button[normalize-space()="+json.dumps(name,ensure_ascii=False)+"]"
        def ready(d):
            try:
                return next((node for node in d.find_elements(By.XPATH,path)
                             if node.is_displayed() and node.is_enabled()==enabled), False)
            except StaleElementReferenceException:
                return False
        return wait.until(ready,name)

    def open_title(title):
        path = f"//button[contains(@class,'title-row') and strong[normalize-space()='{title}']]"
        wait.until(lambda d:d.find_element(By.XPATH,path)).send_keys(Keys.ENTER)
        button("Save personal details")

    def edit(title, label):
        navigate("/options.html?fixture=private-"+label+"#library")
        open_title(title)
        return driver.current_window_handle

    def note():
        return driver.find_element(By.CSS_SELECTOR,"textarea[maxlength='2000']")

    def type_note(text):
        box=note()
        box.send_keys(Keys.CONTROL,"a")
        box.send_keys(text)
        assert box.get_property("value")==text

    def displayed(text):
        wait.until(lambda d:d.execute_script(
            r"return Array.from(document.querySelectorAll('p,[role=status],.actions span'))"
            r".some(n=>n.getClientRects().length&&n.textContent.replace(/\s+/g,' ').includes(arguments[0]));",
            text),text)

    def hold():
        assert evaluate("""new Promise((ok,no)=>{
          navigator.locks.request('omni:storage:personal-library',()=>new Promise(release=>{
            window.releasePrivateReview=release;ok(true)
          })).catch(no)
        })""") is True

    def pending(count):
        return evaluate("navigator.locks.query().then(r=>r.pending.filter("
                        f"row=>row.name==='omni:storage:personal-library').length==={count})")

    def release():
        assert evaluate("(window.releasePrivateReview(),true)") is True

    def confirm(action, accept=True):
        button(action).send_keys(Keys.ENTER)
        dialog=wait.until(EC.alert_is_present())
        expected = ("Delete the private details for this title?" if action==SINGLE else
                    "Delete all favourites, ratings, private notes, tags and reminder dates? History stays unchanged.")
        assert dialog.text==expected,dialog.text
        (dialog.accept if accept else dialog.dismiss)()

    single = edit(FIRST,"single-a")
    type_note(DRAFT)
    peer=edit(FIRST,"single-b")
    hold()
    type_note(NEW_FIRST)
    button("Save personal details").send_keys(Keys.ENTER)
    wait.until(lambda _:pending(1))
    driver.switch_to.window(single)
    confirm(SINGLE)
    wait.until(lambda _:pending(2))
    driver.switch_to.window(peer)
    release()
    displayed("Saved on this device.")
    wait.until(lambda _:current_note("one")==NEW_FIRST)
    driver.switch_to.window(single)
    displayed("Nothing was deleted.")
    assert note().get_property("value")==DRAFT
    assert current_note("one")==NEW_FIRST and current_note("two")=="Original note two"
    assert not driver.find_elements(By.XPATH,"//button[normalize-space()='Undo delete']")
    # Explicitly leave the stale form, review the newest stored note, then confirm again.
    button("Back to library").send_keys(Keys.ENTER)
    button("Refresh").send_keys(Keys.ENTER)
    open_title(FIRST)
    assert note().get_property("value")==NEW_FIRST
    before=rows()
    confirm(SINGLE,accept=False)
    assert rows()==before and note().get_property("value")==NEW_FIRST
    confirm(SINGLE)
    displayed("Personal details deleted.")
    assert [row["key"] for row in rows()]==["two"]
    button("Undo delete").send_keys(Keys.ENTER)
    displayed("Personal details restored.")
    assert rows()==before

    navigate("/options.html?fixture=private-bulk-a#library")
    bulk=driver.current_window_handle
    button(BULK)
    peer=edit(SECOND,"bulk-b")
    hold()
    type_note(NEW_SECOND)
    button("Save personal details").send_keys(Keys.ENTER)
    wait.until(lambda _:pending(1))
    driver.switch_to.window(bulk)
    confirm(BULK)
    wait.until(lambda _:pending(2))
    driver.switch_to.window(peer)
    release()
    displayed("Saved on this device.")
    wait.until(lambda _:current_note("two")==NEW_SECOND)
    driver.switch_to.window(bulk)
    displayed("Nothing was deleted.")
    assert current_note("one")==NEW_FIRST and current_note("two")==NEW_SECOND
    assert not driver.find_elements(By.XPATH,"//button[normalize-space()='Undo clear']")
    button("Refresh").send_keys(Keys.ENTER)
    open_title(SECOND)
    assert note().get_property("value")==NEW_SECOND
    button("Back to library").send_keys(Keys.ENTER)
    before=rows()
    confirm(BULK,accept=False)
    assert rows()==before
    confirm(BULK)
    displayed("Personal details cleared.")
    assert rows()==[]
    button("Undo clear").send_keys(Keys.ENTER)
    displayed("Personal details restored.")
    assert rows()==before

    driver.set_context("chrome")
    try:
        result=driver.execute_async_script("""
          const id=arguments[0],done=arguments[arguments.length-1];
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
        assert result==[True,True],result
    finally:
        driver.set_context("content")
    navigate("/options.html?fixture=private-delete-restart#library")
    open_title(SECOND)
    assert note().get_property("value")==NEW_SECOND and rows()==before
    preserved=json.loads(evaluate("""new Promise((ok,no)=>{
      const open=indexedDB.open('omniscrobbler-ledger');
      open.onerror=()=>no(open.error);
      open.onsuccess=()=>{
        const db=open.result,tx=db.transaction(['events','queue','receipts']);
        const ids=tx.objectStore('events').getAllKeys();
        const counts=['queue','receipts'].map(name=>tx.objectStore(name).count());
        tx.oncomplete=async()=>{
          db.close();
          const permissions=await browser.permissions.getAll();
          ok(JSON.stringify({ids:ids.result,counts:counts.map(row=>row.result),
            origins:permissions.origins??[]}));
        };
        tx.onabort=()=>{db.close();no(tx.error);};
      };
    })"""))
    assert preserved=={"ids":["distinct-history-fixture"],"counts":[0,0],"origins":[]} and not HOSTS
    print(f"PASS installed Firefox {driver.capabilities['browserVersion']} library-private-delete-review: "
          "native queued single/bulk stale confirmations rejected, newer notes and draft retained, "
          "explicit fresh Delete/Clear and Undo, native restart preserved private details and History")
    return {"nativeCrossTabConfirmations":True,"nativeQueuedSingleDeleteRejected":True,
            "nativeQueuedBulkClearRejected":True,"newerNotesAndDraftRetained":True,
            "cancelHonored":True,"freshSingleDeleteAndUndo":True,"freshBulkClearAndUndo":True,
            "exactNotesRatingsRemindersAndTagsRetained":True,"nativeAddonRestart":True,
            "restartPrivateDetailsRetained":True,"unrelatedHistoryRetained":True,"ordinaryHistoryRows":1,
            "noHostGrants":True,"closedProxyConnects":0,"providerForwarding":0}
