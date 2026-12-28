"""Prove native Journal Link intent across a queued write, work changes, and add-on restart."""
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
    navigate("/options.html?fixture=relationship-review-a#journal")
    first=driver.current_window_handle

    def evaluate(source):
        realm=MainRealm(driver,"#journal")
        try:
            return realm.evaluate(source)
        finally:
            realm.close()

    assert evaluate("""(async()=>{
      const work=(id,title,note='')=>({id,title,category:'book',creator:'',edition:'',status:'active',note});
      await browser.storage.local.set({'journal:v1':{version:1,works:[
        work('a','Synthetic source'),work('b','Synthetic intended target'),
        work('c','Synthetic third work'),work('d','Synthetic removable target'),
        work('e','Synthetic unrelated work','Unrelated private note')],
        edges:[{id:'unrelated',from:'b',to:'e',relation:'cites'}],
        occurrences:[{id:'unrelated-session',workId:'e',date:'2026-11-30',minutes:14,completed:false,
          provenance:'self-reported'}],editions:[]}});
      return true;
    })()""") is True
    driver.refresh()
    navigate("/options.html?fixture=relationship-review-b#journal")
    peer=driver.current_window_handle

    def state():
        return json.loads(evaluate(
            "browser.storage.local.get('journal:v1').then(r=>JSON.stringify(r['journal:v1']))"))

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
        return wait.until(available, label)

    def press(label):
        button(label).send_keys(Keys.ENTER)

    def field(label, element="select"):
        xpath="//label[starts-with(normalize-space(),"+json.dumps(label)+")]/"+element
        return wait.until(lambda d:d.find_element(By.XPATH,xpath))

    def pick(label, value):
        Select(field(label)).select_by_value(value)

    def pick_work(value):
        Select(driver.find_element(By.CSS_SELECTOR,"select[aria-label='Select work']")).select_by_value(value)

    def edges():
        return [(row["from"],row["to"],row["relation"]) for row in state()["edges"]
                if row["id"]!="unrelated"]

    # Deliberately hold the actual storage lock in another real extension tab.
    assert evaluate("""new Promise((resolve,reject)=>{
      navigator.locks.request('omni:storage:journal:v1',()=>new Promise(release=>{
        window.releaseRelationshipFixture=release; resolve(true);
      })).catch(reject);
    })""") is True
    driver.switch_to.window(first)
    pick("Related work","b")
    pick("Relationship","related-to")
    press("Link works")
    wait.until(lambda _: evaluate("""navigator.locks.query().then(r=>r.pending.some(
      row=>row.name==='omni:storage:journal:v1'))"""))
    assert not field("Related work").is_enabled() and not field("Relationship").is_enabled()
    assert not edges()
    driver.switch_to.window(peer)
    assert evaluate("(window.releaseRelationshipFixture(), true)") is True
    driver.switch_to.window(first)
    event("Relationship saved.")
    assert edges()==[("a","b","related-to")]

    pick("Related work","c")
    pick("Relationship","explains")
    driver.switch_to.window(peer)
    driver.refresh()
    pick_work("c")
    press("Edit work metadata in form above")
    title=field("Title","input")
    title.send_keys(Keys.CONTROL,"a")
    title.send_keys("Repurposed third work")
    press("Save metadata")
    event("Work metadata updated.")
    newer=state()
    assert newer["works"][2]["title"]=="Repurposed third work"
    driver.switch_to.window(first)
    assert Select(field("Related work")).first_selected_option.text=="Synthetic third work"
    press("Link works")
    event("Review the current works before linking.","alert")
    event("Draft kept: Synthetic source → explains → Synthetic third work.")
    event("Current works: Synthetic source → explains → Repurposed third work.")
    assert state()==newer and Select(field("Relationship")).first_selected_option.get_property("value")=="explains"
    button("Link works",enabled=False)
    press("Review current works")
    button("Link works")
    assert state()==newer, "Confirming the current target is not a save"
    press("Link works")
    event("Relationship saved.")
    assert edges()==[("a","b","related-to"),("a","c","explains")]

    pick("Related work","d")
    pick("Relationship","revisits")
    driver.switch_to.window(peer)
    pick_work("d")
    press("Delete work")
    wait.until(EC.alert_is_present()).accept()
    event("Work deleted. Undo is available.")
    deleted=state()
    assert not any(row["id"]=="d" for row in deleted["works"])
    driver.switch_to.window(first)
    press("Link works")
    event("Review the current works before linking.","alert")
    event("Draft kept: Synthetic source → revisits → Synthetic removable target.")
    assert state()==deleted and Select(field("Relationship")).first_selected_option.get_property("value")=="revisits"
    button("Review current works",enabled=False)
    button("Link works",enabled=False)
    pick("Related work","b")
    press("Review current works")
    assert state()==deleted
    press("Link works")
    event("Relationship saved.")
    assert edges()==[("a","b","related-to"),("a","c","explains"),("a","b","revisits")]

    def rename_third(title):
        driver.switch_to.window(peer)
        driver.refresh()
        pick_work("c")
        press("Edit work metadata in form above")
        node=field("Title","input")
        node.send_keys(Keys.CONTROL,"a")
        node.send_keys(title)
        press("Save metadata")
        event("Work metadata updated.")
        latest=state()
        driver.switch_to.window(first)
        return latest

    def edge_action(caption, action):
        scope="//div[span[normalize-space()="+json.dumps(caption,ensure_ascii=False)+"]]/"
        locator=(By.XPATH,scope+"button[normalize-space()="+json.dumps(action)+"]")
        wait.until(EC.element_to_be_clickable(locator)).send_keys(Keys.ENTER)

    changed=rename_third("Renamed third work")
    edge_action("Synthetic source → explains → Repurposed third work","Unlink")
    event("Review the current works before unlinking.","alert")
    assert state()==changed
    assert Select(field("Relationship")).first_selected_option.get_property("value")=="revisits"
    assert Select(field("Related work")).first_selected_option.get_property("value")=="b"
    edge_action("Synthetic source → explains → Renamed third work","Unlink")
    event("Relationship removed. Undo is available.")
    assert edges()==[("a","b","related-to"),("a","b","revisits")]
    changed_again=rename_third("Newest third work")
    edge_action("Relationship removed.","Undo")
    event("A work in this relationship changed. Nothing was restored.","alert")
    assert state()==changed_again

    # Fresh unlink and Undo still work, preserving the same edge ID and unrelated graph state.
    edge_action("Synthetic source → related-to → Synthetic intended target","Unlink")
    event("Relationship removed. Undo is available.")
    edge_action("Relationship removed.","Undo")
    event("Relationship restored.")
    assert state()==changed_again
    pick("Related work","c")
    pick("Relationship","explains")
    press("Link works")
    event("Relationship saved.")
    assert edges()==[("a","b","related-to"),("a","b","revisits"),("a","c","explains")]
    before_restart=state()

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
    navigate("/options.html?fixture=relationship-review-restarted#journal")
    button("Link works",enabled=False)
    assert state()==before_restart and not HOSTS
    assert before_restart["occurrences"][0]["id"]=="unrelated-session"
    assert before_restart["edges"][0]["id"]=="unrelated"
    assert before_restart["works"][-1]["note"]=="Unrelated private note"
    assert evaluate("""new Promise((ok,no)=>{
      const open=indexedDB.open('omniscrobbler-ledger');open.onerror=()=>no(open.error);
      open.onsuccess=()=>{
        const db=open.result,tx=db.transaction(['events','queue','receipts']);
        const counts=['events','queue','receipts'].map(n=>tx.objectStore(n).count());
        tx.oncomplete=()=>{db.close();ok(counts.every(row=>row.result===0));};
        tx.onabort=()=>{db.close();no(tx.error);};
      };
    })""") is True
    print(f"PASS installed Firefox {driver.capabilities['browserVersion']} journal-relationship-review: "
          "original queued link saved, repurposed and deleted targets failed closed, draft and "
          "explicit re-review preserved, stale Unlink/Undo rejected, fresh links and unrelated data survived native restart")
    return {"nativeTwoTabs":True,"actualJournalWriteWait":True,"submittedRelationshipFrozen":True,
            "repurposedTargetRejected":True,"deletedTargetRejected":True,"linkDraftRetained":True,
            "explicitReviewWithoutSave":True,"freshReviewedLinksPersisted":True,
            "staleUnlinkEndpointRejected":True,"staleRestoreEndpointRejected":True,
            "freshUnlinkUndoPreservedIdentity":True,"pendingLinkFormRetained":True,
            "nativeAddonRestart":True,"restartGraphRetained":True,"unrelatedPrivateDataRetained":True,
            "ordinaryHistoryRows":0,"closedProxyConnects":0,"providerForwarding":0}
