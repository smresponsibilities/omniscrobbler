"""Exact native queue races for chapter, bookmark, and observed-progress authorizations."""
import json

from selenium.common.exceptions import StaleElementReferenceException
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.support.ui import Select

from firefox_bidi import MainRealm
from firefox_lookup_policy import HOSTS, RELEASE_FIRST
from firefox_package_proof import ADDON_ID


def run(driver,wait,navigate):
    RELEASE_FIRST.set()
    navigate("/options.html?fixture=queued-progress-a#journal")
    first=driver.current_window_handle

    def evaluate(source):
        realm=MainRealm(driver,"#journal")
        try:
            return realm.evaluate(source)
        finally:
            realm.close()

    assert evaluate("""(async()=>{
      const cases=['mark','audio','observed','reading'];
      const work=id=>({id,title:'Synthetic '+id,category:'book',creator:'',edition:'',
        status:'active',note:'Private note '+id});
      const editions=cases.flatMap(id=>['old','new'].map(name=>({
        id:id+'-'+name,workId:id,label:id+' '+name,format:id==='reading'?'print':'audiobook'})));
      await browser.storage.local.set({'journal:v1':{version:1,works:cases.map(work),editions,
        edges:[],occurrences:[],readingBookmarks:[],listenedChapters:[]}});
      return true;
    })()""") is True
    driver.refresh()
    navigate("/options.html?fixture=queued-progress-b#journal")
    peer=driver.current_window_handle

    def state():
        return json.loads(evaluate(
            "browser.storage.local.get('journal:v1').then(r=>JSON.stringify(r['journal:v1']))"))

    def event(text):
        wait.until(lambda d: d.execute_script(
            "return Array.from(document.querySelectorAll('[role=status]'))"
            r".some(n=>n.getClientRects().length && n.textContent.replace(/\s+/g,' ').includes(arguments[0]));",
            text), text)

    def button(label, enabled=True, scope="//"):
        xpath=scope+"button[normalize-space()="+json.dumps(label)+"]"
        def available(d):
            try:
                return next((node for node in d.find_elements(By.XPATH,xpath)
                             if node.is_displayed() and node.is_enabled()==enabled), False)
            except StaleElementReferenceException:
                return False
        return wait.until(available,label)

    def field(label, element):
        xpath="//label[starts-with(normalize-space(),"+json.dumps(label)+")]/"+element
        return wait.until(lambda d:d.find_element(By.XPATH,xpath))

    def pick_work(id):
        selector="select[aria-label='Select work']"
        hold=wait.until(lambda d:d.find_element(By.CSS_SELECTOR,selector))
        Select(hold).select_by_value(id)

    def pending(count):
        return evaluate("navigator.locks.query().then(r=>r.pending.filter("
                        f"row=>row.name==='omni:storage:journal:v1').length==={count})")

    def rows_for(id):
        data=state()
        return {key:[r for r in data.get(key,[]) if r["workId"]==id]
                for key in ("readingBookmarks","listenedChapters")}

    cases=[
      ("mark","Mark chapter listened","Chapter marked listened.",[("Chapter number","7")]),
      ("audio","Save audiobook bookmark","Audiobook bookmark saved.",
        [("Chapter number","8"),("Resume position (seconds, optional)","33")]),
      ("observed","Record observed chapter","Observed chapter recorded.",
        [("Observed chapter","9"),("Observed listening seconds","120"),("Chapter length seconds","120")]),
      ("reading","Save reading bookmark","Manual bookmark saved.",
        [("Position","23"),("Total (optional)","75")]),
    ]
    for id,action,success,values in cases:
        driver.switch_to.window(peer)
        pick_work(id)
        assert evaluate("""new Promise((ok,no)=>{
          navigator.locks.request('omni:storage:journal:v1',()=>new Promise(release=>{
            window.releaseInitialProgress=release; ok(true);
          })).catch(no);
        })""") is True
        label=json.dumps(id+" old")
        scope="//div[preceding-sibling::*[1][self::p and starts-with(normalize-space(),"+label+")]]/"
        button("Remove edition",scope=scope).send_keys(Keys.ENTER)
        wait.until(lambda _:pending(1))
        assert evaluate("""(()=>{
          window.progressBarrierHeld=false;
          navigator.locks.request('omni:storage:journal:v1',()=>new Promise(release=>{
            window.releaseProgressBarrier=release; window.progressBarrierHeld=true;
          }));
          return true;
        })()""") is True
        wait.until(lambda _:pending(2))

        driver.switch_to.window(first)
        pick_work(id)
        selector="//summary[normalize-space()='Resume this work']"
        wait.until(lambda d:d.find_element(By.XPATH,selector))
        if not driver.execute_script("return document.evaluate(arguments[0],document,null,9,null).singleNodeValue.parentElement.open",selector):
            driver.find_element(By.XPATH,selector).click()
        reading=id=="reading"
        edition_label="Bookmark edition" if reading else "Audiobook edition"
        Select(field(edition_label,"select")).select_by_value(id+"-old")
        for label,value in values:
            node=field(label,"input")
            node.send_keys(Keys.CONTROL,"a")
            node.send_keys(value)
        button(action).send_keys(Keys.ENTER)
        wait.until(lambda _:pending(3))

        driver.switch_to.window(peer)
        assert evaluate("(window.releaseInitialProgress(),true)") is True
        wait.until(lambda _:evaluate("window.progressBarrierHeld"))
        assert all(e["id"]!=id+"-old" for e in state()["editions"])
        assert not any(rows_for(id).values())
        driver.switch_to.window(first)
        wait.until(lambda _:Select(field(edition_label,"select")).first_selected_option.get_property("value")==id+"-new")
        assert not field(edition_label,"select").is_enabled()
        driver.switch_to.window(peer)
        assert evaluate("(window.releaseProgressBarrier(),true)") is True
        driver.switch_to.window(first)

        event("The work or edition changed. Review the current edition before saving progress.")
        event(f"{'Reading' if reading else 'Audiobook'} draft kept for {id} old.")
        button(action,enabled=False)
        assert not any(rows_for(id).values())
        for label,value in values:
            assert field(label,"input").get_property("value")==value,(id,label)
        before=state()
        button("Review current reading edition" if reading else "Review current audiobook edition").send_keys(Keys.ENTER)
        assert state()==before, "Review cannot authorize a write by itself"
        button(action).send_keys(Keys.ENTER)
        event(success)
        rows=rows_for(id)
        assert all(row["editionId"]==id+"-new" for parts in rows.values() for row in parts)
        if id in ("mark","observed"):
            assert [(p["chapter"],p["evidence"]) for p in rows["listenedChapters"]]==[
              (7,"user-confirmed") if id=="mark" else (9,"observed")]
        else:
            assert sorted((p["unit"],p["position"]) for p in rows["readingBookmarks"])==(
              [("page",23)] if reading else [("chapter",8),("seconds",33)])
    persisted=state()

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
    navigate("/options.html?fixture=queued-progress-restart#journal")
    button("Add work")
    assert state()==persisted and not HOSTS
    assert all(row["note"]=="Private note "+row["id"] for row in persisted["works"])
    assert evaluate("""new Promise((ok,no)=>{
      const open=indexedDB.open('omniscrobbler-ledger');open.onerror=()=>no(open.error);
      open.onsuccess=()=>{
        const db=open.result,tx=db.transaction(['events','queue','receipts']);
        const counts=['events','queue','receipts'].map(n=>tx.objectStore(n).count());
        tx.oncomplete=()=>{db.close();ok(counts.every(row=>row.result===0));};
        tx.onabort=()=>{db.close();no(tx.error);};
      };
    })""") is True
    print(f"PASS installed Firefox {driver.capabilities['browserVersion']} journal-progress-intent: "
          "native queued mark, audiobook bookmark, observed chapter, and reading bookmark did not "
          "write to any automatic fallback; retained drafts, explicit fresh saves, native restart")
    return {"nativeTwoTabs":True,"nativeEditionDeleteBeforeQueuedWrite":True,
            "markListenedWrongEditionRejected":True,"audiobookBookmarkWrongEditionRejected":True,
            "observedChapterWrongEditionRejected":True,"readingBookmarkWrongEditionRejected":True,
            "visibleFallbackDidNotAuthorizeWrite":True,"allDraftsRetained":True,
            "reviewAloneDidNotWrite":True,"allFreshReviewedWritesPersisted":True,
            "nativeAddonRestart":True,"restartPreservedProgressAndPrivateNotes":True,
            "ordinaryHistoryRows":0,"closedProxyConnects":0,"providerForwarding":0}
