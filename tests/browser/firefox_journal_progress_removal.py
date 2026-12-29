"""Durable exact-package native progress removal, refusal, and Undo controls."""
import json

from selenium.common.exceptions import StaleElementReferenceException
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.support import expected_conditions as EC

from firefox_bidi import MainRealm
from firefox_lookup_policy import HOSTS, RELEASE_FIRST
from firefox_package_proof import ADDON_ID


def run(driver,wait,navigate):
    RELEASE_FIRST.set()
    navigate("/options.html?fixture=progress-remove-a#journal")
    first=driver.current_window_handle

    def evaluate(source):
        realm=MainRealm(driver,"#journal")
        try:
            return realm.evaluate(source)
        finally:
            realm.close()

    assert evaluate("""(async()=>{
      await browser.storage.local.set({'journal:v1':{version:1,works:[
        {id:'book',title:'Synthetic book',category:'book',creator:'',edition:'',
         status:'active',note:'Unrelated private note'}],
        editions:[{id:'audio',workId:'book',label:'Audio fixture',format:'audiobook'},
          {id:'backup',workId:'book',label:'Other audio fixture',format:'audiobook'},
          {id:'print',workId:'book',label:'Print fixture',format:'print'}],
        edges:[],occurrences:[],
        readingBookmarks:[{id:'page',editionId:'print',workId:'book',unit:'page',position:11,total:120,updatedAt:101}],
        listenedChapters:[{id:'chapter',editionId:'audio',workId:'book',chapter:7,evidence:'observed',updatedAt:777},
          {id:'unrelated',editionId:'backup',workId:'book',chapter:12,evidence:'user-confirmed',updatedAt:55}]}});
      return true;
    })()""") is True
    driver.refresh()
    navigate("/options.html?fixture=progress-remove-b#journal")
    peer=driver.current_window_handle

    def state():
        return json.loads(evaluate(
            "browser.storage.local.get('journal:v1').then(r=>JSON.stringify(r['journal:v1']))"))

    def event(text):
        wait.until(lambda d: d.execute_script(
            "return Array.from(document.querySelectorAll('[role=status]'))"
            r".some(n=>n.getClientRects().length && n.textContent.replace(/\s+/g,' ').includes(arguments[0]));",
            text), text)

    def button(label, scope="//"):
        xpath=scope+"button[normalize-space()="+json.dumps(label)+"]"
        def available(d):
            try:
                return next((node for node in d.find_elements(By.XPATH,xpath)
                             if node.is_displayed() and node.is_enabled()), False)
            except StaleElementReferenceException:
                return False
        return wait.until(available,label)

    def field(label, element="input"):
        xpath="//label[starts-with(normalize-space(),"+json.dumps(label)+")]/"+element
        return wait.until(lambda d:d.find_element(By.XPATH,xpath))

    def put(label,value):
        node=field(label)
        node.send_keys(Keys.CONTROL,"a")
        node.send_keys(value)

    def open_resume():
        selector="//summary[normalize-space()='Resume this work']"
        node=wait.until(lambda d:d.find_element(By.XPATH,selector))
        if not driver.execute_script("return arguments[0].parentElement.open",node):
            node.click()

    def remove_audio(evidence, allow=True):
        caption=json.dumps("Audio fixture · chapter 7 · "+evidence,ensure_ascii=False)
        button("Remove listened chapter",scope="//div[span[normalize-space()="+caption+"]]/").send_keys(Keys.ENTER)
        alert=wait.until(EC.alert_is_present())
        if allow:
            alert.accept()
        else:
            alert.dismiss()

    def undo_audio():
        button("Undo",scope="//div[span[normalize-space()='Listened chapter removed.']]/").click()

    def mark():
        put("Chapter number","7")
        button("Mark chapter listened").send_keys(Keys.ENTER)

    def chapter():
        return next((row for row in state()["listenedChapters"] if row["editionId"]=="audio"),None)

    def pending(count):
        return evaluate("navigator.locks.query().then(r=>r.pending.filter("
                        f"row=>row.name==='omni:storage:journal:v1').length==={count})")

    def edition_edit(label, isbn):
        scope="//div[preceding-sibling::*[1][self::p and starts-with(normalize-space(),"+json.dumps(label)+")]]/"
        button("Edit edition",scope=scope).send_keys(Keys.ENTER)
        put("ISBN-10 or ISBN-13 (optional)",isbn)
        button("Update edition").send_keys(Keys.ENTER)
        event("Edition saved locally.")

    # Queue a legitimate same-record upgrade in the other tab before a stale native confirmation.
    open_resume()
    assert evaluate("""new Promise((ok,no)=>{
      navigator.locks.request('omni:storage:journal:v1',()=>new Promise(release=>{
        window.releaseInitialRemove=release; ok(true);
      })).catch(no);
    })""") is True
    mark()
    wait.until(lambda _:pending(1))
    assert evaluate("""(()=>{
      window.removeBarrierHeld=false;
      navigator.locks.request('omni:storage:journal:v1',()=>new Promise(release=>{
        window.releaseRemoveBarrier=release; window.removeBarrierHeld=true;
      }));
      return true;
    })()""") is True
    wait.until(lambda _:pending(2))
    driver.switch_to.window(first)
    open_resume()
    assert chapter()["evidence"]=="observed"
    remove_audio("observed")
    wait.until(lambda _:pending(3))
    driver.switch_to.window(peer)
    assert evaluate("(window.releaseInitialRemove(),true)") is True
    wait.until(lambda _:evaluate("window.removeBarrierHeld"))
    newer=chapter()
    assert newer["id"]=="chapter" and newer["evidence"]=="user-confirmed"
    assert evaluate("(window.releaseRemoveBarrier(),true)") is True
    driver.switch_to.window(first)
    event("This listened chapter changed elsewhere. Review it before removing.")
    assert chapter()==newer
    remove_audio("user-confirmed",allow=False)
    assert chapter()==newer
    remove_audio("user-confirmed")
    event("Listened chapter removed. Undo is available.")
    assert not chapter()
    undo_audio()
    event("Listened chapter restored.")
    assert chapter()==newer

    remove_audio("user-confirmed")
    event("Listened chapter removed. Undo is available.")
    driver.switch_to.window(peer)
    mark()
    event("Chapter marked listened.")
    replacement=chapter()
    assert replacement and replacement["id"]!=newer["id"]
    driver.switch_to.window(first)
    undo_audio()
    event("A listened chapter already exists at this position. Nothing was restored.")
    assert chapter()==replacement

    remove_audio("user-confirmed")
    event("Listened chapter removed. Undo is available.")
    driver.switch_to.window(peer)
    edition_edit("Audio fixture","9780143127796")
    after_audio=state()
    assert next(e for e in after_audio["editions"] if e["id"]=="audio")["isbn"]=="9780143127796"
    driver.switch_to.window(first)
    undo_audio()
    event("The work or edition changed. Nothing was restored.")
    assert state()==after_audio and not chapter()

    # The reading Bookmark Undo had the same edition-identity gap even with row-level CAS.
    def remove_reading():
        scope="//div[preceding-sibling::*[1][self::p and contains(normalize-space(),'Print fixture')]]/"
        button("Remove bookmark",scope=scope).send_keys(Keys.ENTER)
        wait.until(EC.alert_is_present()).accept()

    def undo_reading():
        button("Undo",scope="//div[span[normalize-space()='Bookmark removed.']]/").click()

    original_page=state()["readingBookmarks"][0]
    remove_reading()
    event("Bookmark removed. Undo is available.")
    undo_reading()
    event("Bookmark restored.")
    assert state()["readingBookmarks"]==[original_page]
    remove_reading()
    event("Bookmark removed. Undo is available.")
    driver.switch_to.window(peer)
    edition_edit("Print fixture","9780140449136")
    after_print=state()
    driver.switch_to.window(first)
    undo_reading()
    event("The work or edition changed. Nothing was restored.")
    assert state()==after_print and not state()["readingBookmarks"]

    from selenium.webdriver.support.ui import Select
    Select(field("Bookmark edition","select")).select_by_value("print")
    put("Position","17")
    button("Save reading bookmark").send_keys(Keys.ENTER)
    event("Manual bookmark saved.")
    mark()
    event("Chapter marked listened.")
    first_fresh=chapter()
    assert first_fresh["evidence"]=="user-confirmed"
    driver.switch_to.window(peer)
    remove_audio("user-confirmed")
    event("Listened chapter removed. Undo is available.")
    mark()
    event("Chapter marked listened.")
    peer_fresh=chapter()
    assert peer_fresh["id"]!=first_fresh["id"]
    driver.switch_to.window(first)
    button("Undo listened change").click()
    event("This listened chapter changed after your edit. Nothing was undone.")
    assert chapter()==peer_fresh

    # A current Undo Mark restores the original observed evidence exactly.
    put("Observed chapter","9")
    put("Observed listening seconds","120")
    put("Chapter length seconds","120")
    button("Record observed chapter").send_keys(Keys.ENTER)
    event("Observed chapter recorded.")
    observed=next(row for row in state()["listenedChapters"] if row["editionId"]=="audio" and row["chapter"]==9)
    put("Chapter number","9")
    button("Mark chapter listened").send_keys(Keys.ENTER)
    event("Chapter marked listened.")
    button("Undo listened change").click()
    event("Listened chapter restored.")
    persisted=state()
    assert next(row for row in persisted["listenedChapters"] if row["id"]==observed["id"])==observed
    assert chapter()==peer_fresh
    assert [(row["editionId"],row["position"]) for row in persisted["readingBookmarks"]]==[("print",17)]
    assert persisted["works"][0]["note"]=="Unrelated private note"
    assert any(row["id"]=="unrelated" and row["updatedAt"]==55 for row in persisted["listenedChapters"])

    driver.set_context("chrome")
    try:
        restarted=driver.execute_async_script("""
          const id=arguments[0], done=arguments[arguments.length-1];
          (async()=>{
            const {AddonManager}=ChromeUtils.importESModule('resource://gre/modules/AddonManager.sys.mjs');
            const addon=await AddonManager.getAddonByID(id);
            if (!addon?.isActive) throw new Error('Installed add-on inactive');
            await addon.disable();
            const disabled=!addon.isActive;
            await addon.enable();
            return {disabled,enabled:addon.isActive};
          })().then(done,error=>done({error:String(error)}));
        """,ADDON_ID)
        assert restarted=={"disabled":True,"enabled":True},restarted
    finally:
        driver.set_context("content")
    navigate("/options.html?fixture=progress-remove-restarted#journal")
    button("Add work")
    assert state()==persisted and not HOSTS
    assert evaluate("""new Promise((ok,no)=>{
      const open=indexedDB.open('omniscrobbler-ledger');open.onerror=()=>no(open.error);
      open.onsuccess=()=>{
        const db=open.result,tx=db.transaction(['events','queue','receipts']);
        const counts=['events','queue','receipts'].map(n=>tx.objectStore(n).count());
        tx.oncomplete=()=>{db.close();ok(counts.every(row=>row.result===0));};
        tx.onabort=()=>{db.close();no(tx.error);};
      };
    })""") is True
    print(f"PASS installed Firefox {driver.capabilities['browserVersion']} journal-progress-removal: "
          "blocked stale removal and stale Undo, preserved new evidence, fresh chapter and bookmark "
          "Undo restored exact rows, deliberate new saves survived add-on restart")
    return {"nativeTwoTabs":True,"nativeQueuedRemoveAfterNewConfirmation":True,
            "newerConfirmationPreserved":True,"cancelLeftChapterUntouched":True,"freshChapterUndoExact":True,
            "sameChapterReplacementPreserved":True,"repurposedAudioUndoRejected":True,
            "freshReadingUndoExact":True,"repurposedReadingUndoRejected":True,
            "staleUndoMarkPreservedNewerRow":True,"freshUndoMarkRestoredObserved":True,
            "unrelatedActivityAndNotesRetained":True,"nativeAddonRestart":True,"restartProgressRetained":True,
            "ordinaryHistoryRows":0,"closedProxyConnects":0,"providerForwarding":0}
