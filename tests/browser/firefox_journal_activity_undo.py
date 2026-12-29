"""Exercise real local Journal session and relationship Undo across installed Firefox tabs."""
import json

from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.support.ui import Select

from firefox_bidi import MainRealm
from firefox_lookup_policy import HOSTS, RELEASE_FIRST


def run(driver, wait, navigate):
    RELEASE_FIRST.set()
    route_a = "/options.html?fixture=activity-undo-a#journal"
    route_b = "/options.html?fixture=activity-undo-b#journal"
    navigate(route_a)
    first = driver.current_window_handle

    def evaluate(source):
        realm = MainRealm(driver, "#journal")
        try:
            return realm.evaluate(source)
        finally:
            realm.close()

    assert evaluate("""(async()=>{
      const work=(id,title)=>({id,title,category:'book',creator:'',edition:'',status:'active',note:''});
      const session=(id,date,minutes)=>({id,workId:'alpha',date,minutes,completed:false,
        provenance:'self-reported'});
      await browser.storage.local.set({'journal:v1':{version:1,
        works:[work('alpha','Synthetic primary work'),work('beta','Synthetic connected work'),
               work('gamma','Synthetic unrelated work')],
        editions:[{id:'edition-a',workId:'alpha',label:'Owned print edition',format:'print'}],
        occurrences:[{...session('fixture-session','2026-12-01',28),editionId:'edition-a'},
          session('other-session','2026-12-02',15)],
        edges:[{id:'fixture-edge',from:'alpha',to:'beta',relation:'related-to'},
               {id:'other-edge',from:'alpha',to:'gamma',relation:'cites'}]}});
      return true;
    })()""") is True
    driver.refresh()
    navigate(route_b)
    peer = driver.current_window_handle
    driver.switch_to.window(first)

    def state():
        return json.loads(evaluate("browser.storage.local.get('journal:v1').then(v=>JSON.stringify(v['journal:v1']))"))

    def update_peer(source):
        driver.switch_to.window(peer)
        try:
            assert evaluate(f"""(async()=>{{
              const {{'journal:v1':data}}=await browser.storage.local.get('journal:v1');
              {source}
              await browser.storage.local.set({{'journal:v1':data}});
              return true;
            }})()""") is True
        finally:
            driver.switch_to.window(first)

    def button(label, scope="//"):
        xpath = scope + f"button[normalize-space()={json.dumps(label,ensure_ascii=False)}]"
        return wait.until(lambda d: next((e for e in d.find_elements(By.XPATH,xpath)
                                          if e.is_displayed() and e.is_enabled()),False))

    def row_button(prefix, label):
        scope = f"//div[span[starts-with(normalize-space(),{json.dumps(prefix,ensure_ascii=False)})]]/"
        return button(label,scope)

    def undo(prefix):
        row_button(prefix,"Undo").send_keys(Keys.ENTER)

    def status(text, role="status"):
        wait.until(lambda d: any(text in e.text for e in d.find_elements(By.CSS_SELECTOR,f"[role={role}]")))

    def field(label, element):
        return driver.find_element(By.XPATH,f"//label[starts-with(normalize-space(),{json.dumps(label)})]/{element}")

    def stored_row(value, collection, key):
        return next((row for row in value[collection] if row["id"]==key),None)

    session_label="2026-12-01 · 28 min"
    edge_prefix="Synthetic primary work → "
    row_button(session_label,"Remove")
    initial=state()
    draft=field("Reported minutes","input")
    draft.send_keys(Keys.CONTROL,"a")
    draft.send_keys("77")
    row_button(session_label,"Remove").send_keys(Keys.ENTER)
    status("Session removed. Undo is available.")
    assert not stored_row(state(),"occurrences","fixture-session")
    update_peer("data.works.find(row=>row.id==='gamma').note='Newer unrelated private note';")
    undo("Session removed.")
    status("Session restored.")
    restored=state()
    assert restored["occurrences"]==initial["occurrences"]
    assert restored["works"][2]["note"]=="Newer unrelated private note"
    assert field("Reported minutes","input").get_property("value")=="77"

    row_button(edge_prefix+"related-to → Synthetic connected work","Unlink").send_keys(Keys.ENTER)
    status("Relationship removed. Undo is available.")
    update_peer("data.edges.find(row=>row.id==='other-edge').relation='explains';")
    undo("Relationship removed.")
    status("Relationship restored.")
    restored=state()
    assert stored_row(restored,"edges","fixture-edge")==initial["edges"][0]
    assert stored_row(restored,"edges","other-edge")["relation"]=="explains"
    assert restored["occurrences"]==initial["occurrences"]
    driver.refresh()
    row_button(session_label,"Remove")
    assert state()==restored

    draft=field("Reported minutes","input")
    draft.send_keys(Keys.CONTROL,"a")
    draft.send_keys("77")
    update_peer("data.occurrences.find(row=>row.id==='fixture-session').minutes=30;")
    row_button(session_label,"Remove").send_keys(Keys.ENTER)
    status("This session changed elsewhere. Review it before removing.","alert")
    assert stored_row(state(),"occurrences","fixture-session")["minutes"]==30
    assert field("Reported minutes","input").get_property("value")=="77"
    row_button("2026-12-01 · 30 min","Remove").send_keys(Keys.ENTER)
    status("Session removed. Undo is available.")
    assert not stored_row(state(),"occurrences","fixture-session")

    # With the old session gone, a later user can legitimately turn the edition into a PDF.
    driver.switch_to.window(peer)
    driver.refresh()
    button("Edit edition").send_keys(Keys.ENTER)
    Select(field("Format","select")).select_by_value("pdf")
    button("Update edition").send_keys(Keys.ENTER)
    status("Edition saved locally.")
    newer_edition=state()
    assert newer_edition["editions"][0]["format"]=="pdf"
    driver.switch_to.window(first)
    undo("Session removed.")
    status("This session’s edition changed or was removed. Nothing was restored.","alert")
    assert state()==newer_edition and field("Reported minutes","input").get_property("value")=="77"

    update_peer("data.edges.find(row=>row.id==='fixture-edge').relation='revisits';")
    row_button(edge_prefix+"related-to → Synthetic connected work","Unlink").send_keys(Keys.ENTER)
    status("This relationship changed elsewhere. Review it before unlinking.","alert")
    assert stored_row(state(),"edges","fixture-edge")["relation"]=="revisits"
    row_button(edge_prefix+"revisits → Synthetic connected work","Unlink").send_keys(Keys.ENTER)
    status("Relationship removed. Undo is available.")
    assert not stored_row(state(),"edges","fixture-edge")

    # A genuine later Link works creates a new directed relation under its own ID.
    driver.switch_to.window(peer)
    driver.refresh()
    Select(field("Related work","select")).select_by_value("beta")
    Select(field("Relationship","select")).select_by_value("explains")
    button("Link works").send_keys(Keys.ENTER)
    status("Relationship saved.")
    later=state()
    replacement=next(e for e in later["edges"] if e["from"]=="alpha" and e["to"]=="beta")
    assert replacement["relation"]=="explains" and replacement["id"]!="fixture-edge"
    driver.switch_to.window(first)
    undo("Relationship removed.")
    status("These relationships changed after unlinking. Nothing was restored.","alert")
    assert state()==later

    row_button(edge_prefix+"explains → Synthetic connected work","Unlink").send_keys(Keys.ENTER)
    status("Relationship removed. Undo is available.")
    undo("Relationship removed.")
    status("Relationship restored.")
    latest=state()
    assert latest==later and stored_row(latest,"occurrences","other-session")==initial["occurrences"][1]
    assert latest["works"][2]["note"]=="Newer unrelated private note"
    assert field("Reported minutes","input").get_property("value")=="77"
    driver.refresh()
    row_button(edge_prefix+"explains → Synthetic connected work","Unlink")
    assert state()==latest and not HOSTS
    assert evaluate("""new Promise((ok,no)=>{
      const open=indexedDB.open('omniscrobbler-ledger');open.onerror=()=>no(open.error);
      open.onsuccess=()=>{
        const db=open.result,tx=db.transaction(['events','queue','receipts']);
        const counts=['events','queue','receipts'].map(n=>tx.objectStore(n).count());
        tx.oncomplete=()=>{db.close();ok(counts.every(row=>row.result===0));};
        tx.onabort=()=>{db.close();no(tx.error);};
      };
    })""") is True
    print(f"PASS installed Firefox {driver.capabilities['browserVersion']} journal-activity-undo: "
          "fresh session/link Undo persisted; stale controls and repurposed/relinked targets were "
          "rejected; unrelated note, activity and open draft retained; zero provider traffic")
    return {"nativeTwoTabs":True,"freshSessionUndoPersisted":True,"freshRelationshipUndoPersisted":True,
            "staleSessionRemoveRejected":True,"staleRelationshipUnlinkRejected":True,
            "repurposedEditionRestoreRejected":True,"replacementRelationshipPreserved":True,
            "unrelatedPrivateDataAndDraftRetained":True,"persistedAfterReload":True,
            "ordinaryHistoryRows":0,"closedProxyConnects":0,"providerForwarding":0}
