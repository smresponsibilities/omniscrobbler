"""Exact Firefox add-on session intent, native two-tab target review, and restart persistence."""
import json

from selenium.common.exceptions import StaleElementReferenceException
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.support import expected_conditions as EC
from selenium.webdriver.support.ui import Select

from firefox_bidi import MainRealm
from firefox_lookup_policy import HOSTS, RELEASE_FIRST
from firefox_package_proof import ADDON_ID


def run(driver, wait, navigate):
    RELEASE_FIRST.set()
    navigate("/options.html?fixture=session-review-a#journal")
    first = driver.current_window_handle

    def evaluate(source):
        realm = MainRealm(driver, "#journal")
        try:
            return realm.evaluate(source)
        finally:
            realm.close()

    assert evaluate("""(async()=>{
      const work=(id,title,note='')=>({id,title,category:'book',creator:'',edition:'',status:'active',note});
      await browser.storage.local.set({'journal:v1':{version:1,works:[
        work('book','Synthetic primary book'),work('delete','Synthetic removable book'),
        work('other','Synthetic other book','Unrelated private note')],
        editions:[{id:'print',workId:'book',label:'Owned print',format:'print'},
          {id:'ebook',workId:'book',label:'Owned ebook',format:'ebook'},
          {id:'remove',workId:'book',label:'Removable edition',format:'print'}],
        occurrences:[{id:'unrelated',workId:'other',date:'2026-11-30',minutes:14,completed:false,
          provenance:'self-reported'}],edges:[]}});
      return true;
    })()""") is True
    driver.refresh()
    navigate("/options.html?fixture=session-review-b#journal")
    peer = driver.current_window_handle
    driver.switch_to.window(first)

    def state():
        return json.loads(evaluate(
            "browser.storage.local.get('journal:v1').then(r=>JSON.stringify(r['journal:v1']))"))

    def event(text, role="status"):
        wait.until(lambda d: d.execute_script(
            "return Array.from(document.querySelectorAll('[role=' + arguments[1] + ']'))"
            r".some(node=>node.getClientRects().length && node.textContent.replace(/\s+/g,' ').includes(arguments[0]));",
            text, role), text)

    def button(label, enabled=True):
        locator = (By.XPATH, "//button[normalize-space()=" + json.dumps(label) + "]")
        def available(d):
            try:
                return next((node for node in d.find_elements(*locator)
                             if node.is_displayed() and node.is_enabled()==enabled),False)
            except StaleElementReferenceException:
                return False
        return wait.until(available, label)

    def press(label):
        button(label).send_keys(Keys.ENTER)

    def field(label, element):
        xpath="//label[starts-with(normalize-space(),"+json.dumps(label)+")]/"+element
        return wait.until(lambda d: d.find_element(By.XPATH,xpath))

    def select_edition(value):
        Select(field("Session edition","select")).select_by_value(value)

    def select_work(value):
        Select(driver.find_element(By.CSS_SELECTOR,"select[aria-label='Select work']")).select_by_value(value)

    def set_minutes(value):
        node=field("Reported minutes","input")
        node.send_keys(Keys.CONTROL,"a")
        node.send_keys(str(value))

    def completion():
        return field("Self-reported completion","input")

    def own_sessions():
        return [row for row in state()["occurrences"] if row["id"]!="unrelated"]

    def edition_action(row, action):
        prefix=json.dumps(row)
        text=json.dumps(action)
        locator=(By.XPATH, "//div[preceding-sibling::*[1][self::p and "
                 f"starts-with(normalize-space(),{prefix})]]/button[normalize-space()={text}]")
        wait.until(EC.element_to_be_clickable(locator)).send_keys(Keys.ENTER)

    # Another real extension tab deliberately holds the same Web Lock the app uses.
    driver.switch_to.window(peer)
    assert evaluate("""new Promise((resolve,reject)=>{
      navigator.locks.request('omni:storage:journal:v1',()=>new Promise(release=>{
        window.releaseSingleSessionFixture=release; resolve(true);
      })).catch(reject);
    })""") is True
    driver.switch_to.window(first)
    select_edition("print")
    set_minutes(22)
    submitted_date=field("Session date","input").get_property("value")
    assert submitted_date and not completion().is_selected()
    press("Log session")
    wait.until(lambda _: evaluate("""navigator.locks.query().then(r=>r.pending.some(
      row=>row.name==='omni:storage:journal:v1'))"""))
    assert not field("Session date","input").is_enabled()
    assert not field("Reported minutes","input").is_enabled()
    assert not completion().is_enabled() and not field("Session edition","select").is_enabled()
    assert not own_sessions()
    driver.switch_to.window(peer)
    assert evaluate("(window.releaseSingleSessionFixture(), true)") is True
    driver.switch_to.window(first)
    event("Self-reported session added.")
    rows=own_sessions()
    assert len(rows)==1 and rows[0]["date"]==submitted_date and rows[0]["minutes"]==22
    assert rows[0]["editionId"]=="print" and rows[0]["completed"] is False

    select_edition("ebook")
    set_minutes(44)
    completion().send_keys(Keys.SPACE)
    assert completion().is_selected()
    assert Select(field("Session edition","select")).first_selected_option.text=="Owned ebook (ebook)"
    driver.switch_to.window(peer)
    driver.refresh()
    edition_action("Owned ebook","Edit edition")
    Select(field("Format","select")).select_by_value("pdf")
    press("Update edition")
    event("Edition saved locally.")
    after_latest=state()
    assert next(row for row in after_latest["editions"] if row["id"]=="ebook")["format"]=="pdf"
    driver.switch_to.window(first)
    press("Log session")
    event("Review the current target before logging.", "alert")
    event("Current target: Synthetic primary book · Owned ebook (pdf).")
    button("Log session", enabled=False)
    assert field("Reported minutes","input").get_property("value")=="44"
    assert completion().is_selected() and state()==after_latest
    # Acknowledging the new target is not a save. A separate Log must still occur.
    press("Review current session target")
    button("Log session")
    assert state()==after_latest
    press("Log session")
    event("Self-reported session added.")
    rows=own_sessions()
    assert len(rows)==2 and rows[1]["editionId"]=="ebook" and rows[1]["minutes"]==44
    assert rows[1]["completed"] is True

    select_edition("remove")
    set_minutes(57)
    driver.switch_to.window(peer)
    driver.refresh()
    edition_action("Removable edition","Remove edition")
    event("Edition removed. Undo is available.")
    after_removal=state()
    driver.switch_to.window(first)
    press("Log session")
    event("Review the current target before logging.", "alert")
    event("Draft kept for Synthetic primary book · Removable edition (print).")
    event("Current target: Synthetic primary book · unspecified edition.")
    button("Log session", enabled=False)
    assert state()==after_removal and field("Reported minutes","input").get_property("value")=="57"

    select_work("delete")
    press("Review current session target")
    assert state()==after_removal
    driver.switch_to.window(peer)
    select_work("delete")
    press("Delete work")
    wait.until(EC.alert_is_present()).accept()
    event("Work deleted. Undo is available.")
    after_deletion=state()
    assert not any(row["id"]=="delete" for row in after_deletion["works"])
    driver.switch_to.window(first)
    press("Log session")
    event("Review the current target before logging.", "alert")
    event("Draft kept for Synthetic removable book.")
    button("Log session", enabled=False)
    assert field("Reported minutes","input").get_property("value")=="57"
    assert completion().is_selected() and state()==after_deletion
    select_work("book")
    select_edition("print")
    press("Review current session target")
    assert state()==after_deletion
    press("Log session")
    event("Self-reported session added.")
    rows=own_sessions()
    assert len(rows)==3 and rows[2]["workId"]=="book" and rows[2]["editionId"]=="print"
    assert rows[2]["minutes"]==57 and rows[2]["completed"] is True
    before_restart=state()

    # Genuine add-on disable/enable, then read durable state in a new options document.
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
    navigate("/options.html?fixture=session-review-restarted#journal")
    button("Log session")
    assert state()==before_restart and before_restart["works"][1]["note"]=="Unrelated private note"
    assert before_restart["occurrences"][0]["id"]=="unrelated" and not HOSTS
    assert evaluate("""new Promise((ok,no)=>{
      const open=indexedDB.open('omniscrobbler-ledger');open.onerror=()=>no(open.error);
      open.onsuccess=()=>{
        const db=open.result,tx=db.transaction(['events','queue','receipts']);
        const counts=['events','queue','receipts'].map(n=>tx.objectStore(n).count());
        tx.oncomplete=()=>{db.close();ok(counts.every(row=>row.result===0));};
        tx.onabort=()=>{db.close();no(tx.error);};
      };
    })""") is True
    print(f"PASS installed Firefox {driver.capabilities['browserVersion']} journal-session-review: "
          "trusted submit froze queued fields, newer/deleted targets could not receive a stale session, "
          "draft and unrelated activity survived, fresh saves persisted through add-on restart")
    return {"nativeTwoTabs":True,"actualJournalWriteWait":True,"submittedFieldsFrozen":True,
            "repurposedEditionRejected":True,"deletedEditionRejected":True,"deletedWorkRejected":True,
            "draftRetained":True,"explicitReviewWithoutSave":True,"freshReviewedSave":True,
            "nativeAddonRestart":True,"restartRecordsRetained":True,"unrelatedPrivateDataRetained":True,
            "ordinaryHistoryRows":0,"closedProxyConnects":0,"providerForwarding":0}
