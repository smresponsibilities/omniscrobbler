"""Exact installed Library: History retirement must not delete or silently save private drafts."""
from selenium.common.exceptions import TimeoutException
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys

SAVED = "Fixture History with saved personal details"
UNSAVED = "Fixture History with only a draft"
SAVED_NOTE = "Private annotation saved before clearing"
DRAFT_A = "Unsaved edit on existing personal details"
DRAFT_B = "Unsaved note for a captured-only title"


def run(driver, wait, navigate):
    def button(text):
        return wait.until(lambda d: d.find_element(By.XPATH, f"//button[normalize-space()='{text}']"))

    def open_title(title):
        wait.until(lambda d: d.find_element(By.XPATH,
            f"//button[contains(@class,'title-row') and strong[normalize-space()='{title}']]")).send_keys(Keys.ENTER)
        return wait.until(lambda d: d.find_element(By.XPATH,
            "//label[contains(normalize-space(),'Private note')]/textarea"))

    def source_links():
        return driver.find_elements(By.XPATH, "//a[normalize-space()='Open source']")

    def snapshot():
        return driver.execute_async_script("""
          const done=arguments[arguments.length-1], opening=indexedDB.open('omniscrobbler-ledger');
          opening.onerror=()=>done(null);
          opening.onsuccess=()=>{
            const db=opening.result, stores=['events','queue','receipts'];
            const tx=db.transaction(stores,'readonly'), counts=stores.map(k=>tx.objectStore(k).count());
            tx.onabort=()=>{db.close();done(null);};
            tx.oncomplete=async()=>{
              db.close();
              const stored=await browser.storage.local.get('personal-library');
              const permission=await browser.permissions.getAll();
              done({counts:counts.map(r=>r.result),origins:permission.origins??[],
                personal:(stored['personal-library']??[]).map(({title,note})=>({title,note}))});
            };
          };
        """)

    navigate("/options.html#history")
    history = driver.current_window_handle
    wait.until(lambda d: "No scrobbles yet." in d.find_element(By.TAG_NAME, "body").text)
    assert driver.execute_async_script("""
      const done=arguments[arguments.length-1], now=Date.now(), opening=indexedDB.open('omniscrobbler-ledger');
      opening.onerror=()=>done(false);
      opening.onsuccess=()=>{
        const db=opening.result, tx=db.transaction(['events'],'readwrite'), events=tx.objectStore('events');
        [arguments[0],arguments[1]].forEach((title,index)=>events.add({
          id:'library-retirement-fixture-'+index, createdAt:now+index, startedOnly:true,
          status:'pending', delivered:{}, attempts:0, state:{connectorId:'youtube',kind:'movie',
            rawTitle:title,url:'https://www.youtube.com/watch?v='+(index?'bbbbbbbbbbb':'abcdefghijk'),
            position:150,duration:1200,progress:.125,paused:true,capturedAt:now}
        }));
        tx.onabort=()=>{db.close();done(false);};
        tx.oncomplete=()=>{db.close();done(true);};
      };
    """, SAVED, UNSAVED) is True
    driver.refresh()

    navigate("/options.html#library")
    saved_tab = driver.current_window_handle
    note = open_title(SAVED)
    wait.until(lambda d: len(source_links()) == 1)
    note.send_keys(SAVED_NOTE)
    button("Save personal details").send_keys(Keys.ENTER)
    wait.until(lambda d: "Saved on this device." in d.find_element(By.TAG_NAME, "body").text)
    note.clear()
    note.send_keys(DRAFT_A)

    navigate("/options.html#library")
    draft_tab = driver.current_window_handle
    note_only = open_title(UNSAVED)
    wait.until(lambda d: len(source_links()) == 1)
    note_only.send_keys(DRAFT_B)
    assert button("Save personal details").is_enabled()
    assert snapshot() == {"counts":[2,0,0],"origins":[],"personal":[{"title":SAVED,"note":SAVED_NOTE}]}

    navigate("/options.html#library")
    list_tab = driver.current_window_handle
    wait.until(lambda d: len(d.find_elements(By.CSS_SELECTOR,"button.title-row"))==2)

    driver.switch_to.window(history)
    button("Delete all…").send_keys(Keys.ENTER)
    wait.until(lambda d: "Delete all 2 History entries" in d.find_element(By.TAG_NAME, "body").text)
    button("Yes, delete all").send_keys(Keys.ENTER)
    wait.until(lambda d: "Deleted 2 History entries from this browser." in d.find_element(By.TAG_NAME, "body").text)
    assert snapshot() == {"counts":[0,0,0],"origins":[],"personal":[{"title":SAVED,"note":SAVED_NOTE}]}

    driver.switch_to.window(draft_tab)
    try:
        wait.until(lambda d: not source_links(), "History-only Library detail kept a deleted source")
    except TimeoutException:
        raise AssertionError("Installed Library still exposed a deleted capture and its source after History was cleared")
    assert UNSAVED not in driver.find_element(By.TAG_NAME, "body").text
    assert note_only.get_property("value") == DRAFT_B
    assert not button("Save personal details").is_enabled()

    driver.switch_to.window(saved_tab)
    wait.until(lambda d: not source_links())
    assert SAVED in driver.find_element(By.TAG_NAME, "body").text
    assert note.get_property("value") == DRAFT_A
    assert button("Save personal details").is_enabled(), "Independently saved details must remain editable"

    driver.switch_to.window(list_tab)
    def titles():
        return [item.text for item in driver.find_elements(By.CSS_SELECTOR, "button.title-row strong")]

    wait.until(lambda d: titles()==[SAVED])
    button("Refresh").send_keys(Keys.ENTER)
    wait.until(lambda d: titles()==[SAVED])
    assert snapshot() == {"counts":[0,0,0],"origins":[],"personal":[{"title":SAVED,"note":SAVED_NOTE}]}
    return {"retiredDeletedLibrarySources":True,"capturedOnlyTitleHidden":True,
            "savedPersonalDetailsPreserved":True,"bothUnsavedDraftsPreserved":True,
            "staleCaptureCannotBeSaved":True,"personalStorageUnchanged":True,
            "noHostGrants":True,"remainingHistoryRows":0}

