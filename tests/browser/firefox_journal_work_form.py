"""Exercise Journal work form intent, explicit recovery, and persistence through an exact add-on restart."""
import json

from selenium.common.exceptions import StaleElementReferenceException
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.support import expected_conditions as EC
from selenium.webdriver.support.ui import Select

from firefox_bidi import MainRealm
from firefox_lookup_policy import HOSTS, RELEASE_FIRST
from firefox_package_proof import ADDON_ID


def run(driver,wait,navigate):
    RELEASE_FIRST.set()
    navigate("/options.html?fixture=work-form-a#journal")
    first=driver.current_window_handle

    def evaluate(source):
        realm=MainRealm(driver,"#journal")
        try:
            return realm.evaluate(source)
        finally:
            realm.close()

    assert evaluate("""(async()=>{
      await browser.storage.local.set({'journal:v1':{version:1,works:[
        {id:'original',title:'Original synthetic work',category:'book',creator:'Original creator',
         edition:'First edition',status:'active',note:'Original private note'},
        {id:'other',title:'Unrelated synthetic work',category:'game',creator:'',edition:'',
         status:'planned',note:'Unrelated private note'}],
        edges:[],occurrences:[{id:'unrelated-session',workId:'other',date:'2026-12-01',
          minutes:12,completed:false,provenance:'self-reported'}],editions:[]}});
      return true;
    })()""") is True
    driver.refresh()
    navigate("/options.html?fixture=work-form-b#journal")
    peer=driver.current_window_handle
    driver.switch_to.window(first)

    def state():
        return json.loads(evaluate(
            "browser.storage.local.get('journal:v1').then(r=>JSON.stringify(r['journal:v1']))"))

    def current():
        return next((row for row in state()["works"] if row["id"]=="original"), None)

    def event(text, role="status"):
        wait.until(lambda d: d.execute_script(
            "return Array.from(document.querySelectorAll('[role=' + arguments[1] + ']'))"
            r".some(n=>n.getClientRects().length && n.textContent.replace(/\s+/g,' ').includes(arguments[0]));",
            text, role), text)

    def button(label, enabled=True):
        xpath="//button[normalize-space()=" + json.dumps(label) + "]"
        def available(d):
            try:
                return next((node for node in d.find_elements(By.XPATH,xpath)
                             if node.is_displayed() and node.is_enabled()==enabled), False)
            except StaleElementReferenceException:
                return False
        return wait.until(available,label)

    def press(label):
        button(label).send_keys(Keys.ENTER)

    def field(label, element="input"):
        xpath="//label[starts-with(normalize-space(),"+json.dumps(label)+")]/"+element
        return wait.until(lambda d:d.find_element(By.XPATH,xpath))

    def replace(label, value, element="input"):
        node=field(label,element)
        node.send_keys(Keys.CONTROL,"a")
        node.send_keys(value)

    def lock():
        driver.switch_to.window(peer)
        assert evaluate("""new Promise((ok,no)=>{
          navigator.locks.request('omni:storage:journal:v1',()=>new Promise(release=>{
            window.releaseWorkFormFixture=release; ok(true);
          })).catch(no);
        })""") is True
        driver.switch_to.window(first)

    def pending():
        wait.until(lambda _: evaluate("""navigator.locks.query().then(r=>r.pending.some(
          item=>item.name==='omni:storage:journal:v1'))"""))
        for title,element in [("Title","input"),("Category","select"),("Creator / artist","input"),
                              ("Edition / release / platform","input"),("Status","select"),
                              ("Private note","textarea")]:
            assert not field(title,element).is_enabled(),title

    def release():
        driver.switch_to.window(peer)
        assert evaluate("(window.releaseWorkFormFixture(), true)") is True
        driver.switch_to.window(first)

    def begin_edit():
        press("Edit work metadata in form above")

    replace("Title","Approved synthetic new work")
    replace("Creator / artist","Approved creator")
    replace("Edition / release / platform","Approved edition")
    Select(field("Category","select")).select_by_value("game")
    Select(field("Status","select")).select_by_value("wishlist")
    replace("Private note","Approved synthetic new note","textarea")
    lock()
    press("Add work")
    pending()
    assert len(state()["works"])==2
    release()
    event("Work saved locally.")
    work=state()["works"][-1]
    assert {k:work[k] for k in ("title","creator","edition","category","status","note")}=={
        "title":"Approved synthetic new work","creator":"Approved creator","edition":"Approved edition",
        "category":"game","status":"wishlist","note":"Approved synthetic new note"}

    begin_edit()
    replace("Title","Approved edit title")
    lock()
    press("Save metadata")
    pending()
    button("Cancel edit",enabled=False)
    assert current()["title"]=="Original synthetic work"
    release()
    event("Work metadata updated.")
    assert current()["title"]=="Approved edit title" and current()["note"]=="Original private note"

    begin_edit()
    replace("Title","Left draft title")
    driver.switch_to.window(peer)
    driver.refresh()
    begin_edit()
    replace("Title","Newer right title")
    replace("Private note","Newer private note from the other tab","textarea")
    press("Save metadata")
    event("Work metadata updated.")
    newer=state()
    driver.switch_to.window(first)
    press("Save metadata")
    event("These work details changed in another tab.","alert")
    button("Save metadata",enabled=False)
    assert field("Title").get_property("value")=="Left draft title"
    assert field("Private note","textarea").get_property("value")=="Original private note"
    assert state()==newer
    press("Review current work details")
    button("Save metadata")
    assert state()==newer, "Review alone must not save"
    assert field("Title").get_property("value")=="Left draft title"
    assert field("Private note","textarea").get_property("value")=="Newer private note from the other tab"
    press("Save metadata")
    event("Work metadata updated.")
    assert current()["title"]=="Left draft title"
    assert current()["note"]=="Newer private note from the other tab"

    begin_edit()
    replace("Title","Separate preserved draft")
    replace("Private note","Private draft for explicit new work","textarea")
    driver.switch_to.window(peer)
    driver.refresh()
    press("Delete work")
    wait.until(EC.alert_is_present()).accept()
    event("Work deleted. Undo is available.")
    deleted=state()
    assert not current()
    driver.switch_to.window(first)
    press("Save metadata")
    event("Work no longer exists.","alert")
    event("This work was removed. Your draft is still here.")
    button("Save metadata",enabled=False)
    assert field("Title").get_property("value")=="Separate preserved draft"
    assert field("Private note","textarea").get_property("value")=="Private draft for explicit new work"
    press("Keep as new draft")
    button("Add work")
    assert state()==deleted, "Keeping a draft is not a request to create a work"
    press("Add work")
    event("Work saved locally.")
    persisted=state()
    assert not current()
    saved=persisted["works"][-1]
    assert saved["title"]=="Separate preserved draft" and saved["id"]!="original"
    assert saved["note"]=="Private draft for explicit new work"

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
    navigate("/options.html?fixture=work-form-restarted#journal")
    button("Add work")
    assert state()==persisted and not HOSTS
    assert persisted["works"][0]["note"]=="Unrelated private note"
    assert persisted["occurrences"][0]["id"]=="unrelated-session"
    assert evaluate("""new Promise((ok,no)=>{
      const open=indexedDB.open('omniscrobbler-ledger');open.onerror=()=>no(open.error);
      open.onsuccess=()=>{
        const db=open.result,tx=db.transaction(['events','queue','receipts']);
        const counts=['events','queue','receipts'].map(n=>tx.objectStore(n).count());
        tx.oncomplete=()=>{db.close();ok(counts.every(row=>row.result===0));};
        tx.onabort=()=>{db.close();no(tx.error);};
      };
    })""") is True
    print(f"PASS installed Firefox {driver.capabilities['browserVersion']} journal-work-form: "
          "queued Add/Edit froze fields, explicit conflict review preserved edits and newer private notes, "
          "deleted-work draft recovered without resurrection, new save survived add-on restart")
    return {"nativeTwoTabs":True,"actualJournalWriteWait":True,"submittedWorkFieldsFrozen":True,
            "queuedEditProtected":True,"conflictingEditRejected":True,"newerPrivateNotePreserved":True,
            "typedDraftPreserved":True,"explicitReviewWithoutWrite":True,"freshEditPersisted":True,
            "deletedEditRejected":True,"keptNewDraftWithoutWrite":True,"freshNewIdentityPersisted":True,
            "nativeAddonRestart":True,"restartWorkAndActivityRetained":True,"ordinaryHistoryRows":0,
            "closedProxyConnects":0,"providerForwarding":0}
