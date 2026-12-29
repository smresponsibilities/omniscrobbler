"""Exercise the Journal batch review in two installed Firefox options tabs."""
import json

from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.support.ui import Select

from firefox_bidi import MainRealm
from firefox_lookup_policy import HOSTS, RELEASE_FIRST


def run(driver, wait, navigate):
    RELEASE_FIRST.set()
    navigate("/options.html?fixture=bulk-preview-a#journal")
    first = driver.current_window_handle

    def evaluate(source):
        realm = MainRealm(driver, "#journal")
        try:
            return realm.evaluate(source)
        finally:
            realm.close()

    assert evaluate("""(async()=>{
      const work=(id,title,note)=>({id,title,category:'book',creator:'',edition:'',status:'active',note});
      await browser.storage.local.set({'journal:v1':{version:1,works:[
        work('alpha','Synthetic intended work',''),work('beta','Synthetic alternate work',''),
        work('gamma','Synthetic unrelated work','Unrelated private note')],
        editions:[{id:'print-a',workId:'alpha',label:'Owned print',format:'print'},
          {id:'ebook-a',workId:'alpha',label:'Owned ebook',format:'ebook'}],
        occurrences:[{id:'unrelated',workId:'gamma',date:'2026-11-30',minutes:12,completed:false,
          provenance:'self-reported'}],edges:[]}});
      return true;
    })()""") is True
    driver.refresh()
    navigate("/options.html?fixture=bulk-preview-b#journal")
    peer = driver.current_window_handle
    driver.switch_to.window(first)

    def state():
        return json.loads(evaluate(
            "browser.storage.local.get('journal:v1').then(r=>JSON.stringify(r['journal:v1']))"))

    def event(label, role="status"):
        wait.until(lambda d: d.execute_script(
            "return Array.from(document.querySelectorAll('[role=' + arguments[1] + ']'))"
            ".some(node => node.getClientRects().length && node.textContent.replace(/\\s+/g,' ').includes(arguments[0]));",
            label, role))

    def button(label, enabled=True):
        xpath = "//button[normalize-space()=" + json.dumps(label) + "]"
        return wait.until(lambda d: next((element for element in d.find_elements(By.XPATH,xpath)
                                          if element.is_enabled() == enabled and element.is_displayed()), False))

    def press(label):
        button(label).send_keys(Keys.ENTER)

    def edition(label):
        return Select(driver.find_element(
            By.XPATH, "//label[starts-with(normalize-space(),"+json.dumps(label)+")]/select"))

    def textarea():
        return wait.until(lambda d: d.find_element(
            By.CSS_SELECTOR,"textarea[aria-label='Bulk session lines']"))

    def enter(value):
        text = textarea()
        text.send_keys(Keys.CONTROL,"a")
        text.send_keys(value)
        assert textarea().get_property("value") == value

    def choose_work(work):
        Select(driver.find_element(By.CSS_SELECTOR,"select[aria-label='Select work']")).select_by_value(work)

    def preview(message):
        press("Preview")
        event(message)

    def saved():
        return [row for row in state()["occurrences"] if row["id"]!="unrelated"]

    old = "2026-12-01,22,false"
    latest = "2026-12-02,43,true"
    invalid = "2026-12-01,22,false\n\n2026-12-02,,false"
    enter(invalid)
    preview("1 valid, 1 invalid.")
    event("Line 3: Invalid minutes.", "alert")
    button("Commit valid sessions", enabled=False)
    assert not saved() and textarea().get_property("value")==invalid

    enter(old)
    preview("Reviewed for Synthetic intended work")
    button("Commit valid sessions")
    enter(latest)
    event("Preview again before committing.")
    button("Commit valid sessions", enabled=False)
    assert not saved() and textarea().get_property("value")==latest

    preview("Reviewed for Synthetic intended work")
    choose_work("beta")
    event("Preview again before committing.")
    button("Commit valid sessions", enabled=False)
    assert not saved() and textarea().get_property("value")==latest
    choose_work("alpha")
    button("Commit valid sessions", enabled=False)
    assert not saved()

    edition("Bulk session edition").select_by_value("print-a")
    preview("Owned print")
    edition("Bulk session edition").select_by_value("ebook-a")
    event("Preview again before committing.")
    button("Commit valid sessions", enabled=False)
    assert textarea().get_property("value")==latest and not saved()
    preview("Owned ebook")

    # A different, ordinary Journal tab repurposes the selected edition before Commit.
    driver.switch_to.window(peer)
    driver.refresh()
    button("Edit edition")
    edits=driver.find_elements(By.XPATH,
        "//div[preceding-sibling::*[1][self::p and starts-with(normalize-space(),'Owned ebook')]]/button[normalize-space()='Edit edition']")
    assert len(edits)==1, len(edits)
    edits[0].send_keys(Keys.ENTER)
    edition("Format").select_by_value("pdf")
    press("Update edition")
    event("Edition saved locally.")
    assert next(row for row in state()["editions"] if row["id"]=="ebook-a")["format"]=="pdf"
    driver.switch_to.window(first)

    press("Commit valid sessions")
    event("The reviewed work or edition changed. Preview again before committing.", "alert")
    button("Commit valid sessions", enabled=False)
    assert not saved() and textarea().get_property("value")==latest
    preview("Owned ebook (pdf)")
    press("Commit valid sessions")
    event("1 session(s) added.")
    rows=saved()
    assert len(rows)==1 and {key:rows[0][key] for key in ("workId","editionId","date","minutes","completed")}=={
        "workId":"alpha","editionId":"ebook-a","date":"2026-12-02","minutes":43,"completed":True}
    assert textarea().get_property("value")=="" and not HOSTS

    alternate="2026-12-03,18,false"
    enter(alternate)
    preview("Reviewed for Synthetic intended work")
    choose_work("beta")
    button("Commit valid sessions", enabled=False)
    preview("Reviewed for Synthetic alternate work")
    press("Commit valid sessions")
    event("1 session(s) added.")
    rows=saved()
    assert len(rows)==2 and rows[1]["workId"]=="beta" and rows[1]["minutes"]==18
    assert "editionId" not in rows[1] and all(row["minutes"]!=22 for row in rows)
    persisted=state()
    driver.refresh()
    button("Preview", enabled=False)
    assert state()==persisted and persisted["works"][2]["note"]=="Unrelated private note"
    assert persisted["occurrences"][0]["id"]=="unrelated" and not HOSTS
    assert evaluate("""new Promise((ok,no)=>{
      const open=indexedDB.open('omniscrobbler-ledger');open.onerror=()=>no(open.error);
      open.onsuccess=()=>{
        const db=open.result,tx=db.transaction(['events','queue','receipts']);
        const counts=['events','queue','receipts'].map(n=>tx.objectStore(n).count());
        tx.oncomplete=()=>{db.close();ok(counts.every(row=>row.result===0));};
        tx.onabort=()=>{db.close();no(tx.error);};
      };
    })""") is True

    print(f"PASS installed Firefox {driver.capabilities['browserVersion']} journal-bulk-review: "
          "malformed and stale text/work/edition could not commit, cross-tab drift required Preview "
          "again, fresh exact reviewed batches persisted under both intended works, zero provider traffic")
    return {"nativeTwoTabs":True,"malformedRowsRejected":True,"staleTextRejected":True,
            "wrongWorkRejected":True,"changedEditionRejected":True,"crossTabEditionDriftRejected":True,
            "retainedDraft":True,"freshReviewedBatchPersisted":True,"explicitAlternateWorkPersisted":True,
            "unrelatedJournalDataRetained":True,"persistedAfterReload":True,"ordinaryHistoryRows":0,
            "closedProxyConnects":0,"providerForwarding":0}
