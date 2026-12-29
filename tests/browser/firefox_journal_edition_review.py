"""Protect real installed Journal edition controls across two isolated settings tabs."""
import json

from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys

from firefox_bidi import MainRealm
from firefox_lookup_policy import HOSTS, RELEASE_FIRST

ORIGINAL = "Original linked print"
OTHER = "Original unlinked ebook"
FIRST = "First edited print"
NEWER = "Newer print label"
DRAFT = "Kept print draft"
OTHER_NEW = "Newer ebook label"


def run(driver, wait, navigate):
    RELEASE_FIRST.set()
    navigate("/options.html?fixture=edition-review-a#journal")
    first = driver.current_window_handle

    def evaluate(value):
        active = MainRealm(driver, "#journal")
        try:
            return active.evaluate(value)
        finally:
            active.close()

    assert evaluate(f"""(async()=>{{
      const [label,other]={json.dumps([ORIGINAL,OTHER])};
      const work={{id:'fixture-book',title:'Synthetic edition review book',category:'book',
        creator:'',edition:'',status:'active',note:'Keep unrelated private note'}};
      const editions=[{{id:'fixture-print',workId:work.id,label,format:'print'}},
        {{id:'fixture-ebook',workId:work.id,label:other,format:'ebook'}}];
      const occurrences=[{{id:'fixture-session',workId:work.id,editionId:'fixture-print',
        date:'2026-12-01',minutes:28,completed:false,provenance:'self-reported'}}];
      await browser.storage.local.set({{'journal:v1':{{version:1,works:[work],editions,occurrences,edges:[]}}}});
      return true;
    }})()""") is True
    driver.refresh()

    def state():
        return json.loads(evaluate("browser.storage.local.get('journal:v1').then(r=>JSON.stringify(r['journal:v1']))"))

    def ready(label, scope="//"):
        xpath = scope + f"button[normalize-space()={json.dumps(label,ensure_ascii=False)}]"
        return wait.until(lambda d: next((e for e in d.find_elements(By.XPATH,xpath)
                                          if e.is_enabled() and e.is_displayed()),False))

    def edition_button(row, button):
        return ready(button, f"//p[starts-with(normalize-space(),{json.dumps(row+' · ',ensure_ascii=False)})]"
                             "/following-sibling::div[1]/")

    def field():
        return driver.find_element(By.XPATH,"//label[contains(.,'Edition label')]/input")

    def text(msg, role="status"):
        wait.until(lambda d: any(msg in node.text for node in d.find_elements(By.CSS_SELECTOR,f"[role={role}]")))

    def edition_visible(label, medium="print"):
        wait.until(lambda d: label+" · "+medium in d.find_element(By.TAG_NAME,"body").text)

    def input_title(title):
        field().send_keys(Keys.CONTROL,"a")
        field().send_keys(title)

    def edit(row, title, medium="print"):
        edition_button(row,"Edit edition").send_keys(Keys.ENTER)
        input_title(title)
        ready("Update edition").send_keys(Keys.ENTER)
        text("Edition saved locally.")
        edition_visible(title,medium)

    edition_visible(ORIGINAL)
    before = state()
    edit(ORIGINAL,FIRST)
    first_edit = state()
    assert first_edit["editions"][0]["label"] == FIRST and first_edit["occurrences"] == before["occurrences"]
    edition_button(FIRST,"Edit edition").send_keys(Keys.ENTER)
    input_title(DRAFT)
    assert field().get_property("value") == DRAFT
    navigate("/options.html?fixture=edition-review-b#journal")
    peer = driver.current_window_handle
    edition_visible(FIRST)
    edit(FIRST,NEWER)
    edit(OTHER,OTHER_NEW,"ebook")
    newer = state()
    assert [row["label"] for row in newer["editions"]] == [NEWER,OTHER_NEW]

    driver.switch_to.window(first)
    assert state() == newer
    ready("Undo edition edit").send_keys(Keys.ENTER)
    text("This edition changed after your edit. Nothing was undone.","alert")
    assert state() == newer and field().get_property("value") == DRAFT
    edition_visible(NEWER)

    ready("Update edition").send_keys(Keys.ENTER)
    text("This edition changed elsewhere. Review the current edition before saving.","alert")
    assert state() == newer and field().get_property("value") == DRAFT
    assert not driver.find_element(By.XPATH,"//button[normalize-space()='Update edition']").is_enabled()
    assert "Current edition: " + NEWER in driver.find_element(By.TAG_NAME,"body").text
    ready("Review current edition").send_keys(Keys.ENTER)
    assert field().get_property("value") == DRAFT
    ready("Update edition").send_keys(Keys.ENTER)
    text("Edition saved locally.")
    edition_visible(DRAFT)
    applied = state()
    assert applied["editions"] == [{**newer["editions"][0],"label":DRAFT},newer["editions"][1]]
    assert applied["occurrences"] == newer["occurrences"]
    ready("Undo edition edit").send_keys(Keys.ENTER)
    text("Edition restored.")
    assert state() == newer and field().get_property("value") == DRAFT

    # Both settings tabs are genuine. A removed/renamed edition must not inherit an old button's decision.
    driver.switch_to.window(peer)
    edit(OTHER_NEW,OTHER_NEW+" again","ebook")
    later = state()
    driver.switch_to.window(first)
    edition_button(OTHER_NEW,"Remove edition").send_keys(Keys.ENTER)
    text("This edition changed elsewhere. Review it before removing.","alert")
    assert state() == later
    edition_visible(OTHER_NEW+" again","ebook")
    edition_button(OTHER_NEW+" again","Remove edition").send_keys(Keys.ENTER)
    text("Edition removed. Undo is available.")
    assert state()["editions"] == [later["editions"][0]]
    ready("Undo","//span[normalize-space()='Edition removed.']/following-sibling::").send_keys(Keys.ENTER)
    text("Edition restored.")
    restored = state()
    assert restored == later and restored["works"] == before["works"]
    assert restored["occurrences"] == before["occurrences"] and not HOSTS
    assert evaluate("""new Promise((done,fail)=>{
      const open=indexedDB.open('omniscrobbler-ledger');open.onerror=()=>fail(open.error);
      open.onsuccess=()=>{
        const db=open.result,tx=db.transaction(['events','queue','receipts']);
        const counts=['events','queue','receipts'].map(name=>tx.objectStore(name).count());
        tx.oncomplete=()=>{db.close();done(counts.every(row=>row.result===0));};
        tx.onabort=()=>{db.close();fail(tx.error);};
      };
    })""") is True
    print(f"PASS installed Firefox {driver.capabilities['browserVersion']} journal-edition-review: "
          "stale Undo, Save and Remove preserved newer state; kept draft and deliberate current review "
          "enabled fresh Save and Undo; fresh Remove/Undo restored the exact edition, no provider traffic")
    return {"nativeTwoTabs":True,"staleUndoRejected":True,"staleSaveRejected":True,
            "staleRemoveRejected":True,"newerEditionAndDraftPreserved":True,
            "explicitContemporaryReview":True,"freshUndoRestored":True,"freshRemoveUndoRestored":True,
            "linkedSessionAndPrivateNotesRetained":True,"ordinaryHistoryRows":0,
            "closedProxyConnects":0,"providerForwarding":0}
