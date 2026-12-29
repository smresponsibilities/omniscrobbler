"""Two real History documents, durable row conflicts and exact delivery bindings."""
import os

from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.support import expected_conditions as EC

POSITION = "Fixture ordinary queued episode"
LOCAL = "Synthetic local title review"
LOCAL_ID = "w105-local-metadata"
SAVE = (By.XPATH, "//button[normalize-space()='Save']")
SAVE_LOCAL = (By.XPATH, "//button[normalize-space()='Save locally']")
REVIEW = (By.XPATH, "//button[normalize-space()='Review current entry']")
EPISODE = (By.CSS_SELECTOR, "input[aria-label='Edit episode']")
TITLE = (By.CSS_SELECTOR, "input[aria-label='Corrected title']")


def run(driver, wait, navigate, state):
    navigate("/options.html#history")
    wait.until(lambda _: state("ready"))
    assert driver.execute_async_script("""
      const done=arguments[arguments.length-1];
      browser.storage.local.get('settings').then(({settings})=>
        browser.storage.local.set({settings:{...settings,undoWindowSeconds:86400}}))
        .then(()=>done(true),()=>done(false));
    """) is True
    baseline=state("queued-edit-seed")
    assert baseline["jobs"]==2 and baseline["receipts"]==0

    def replace(field, value):
        element=wait.until(EC.element_to_be_clickable(field))
        element.send_keys(Keys.CONTROL, "a")
        element.send_keys(str(value))
        assert element.get_property("value")==str(value)

    def press(button):
        wait.until(EC.element_to_be_clickable(button)).send_keys(Keys.ENTER)

    def reviewed_status(expected):
        wait.until(lambda d:d.execute_script("""
          const text=arguments[0];
          return [...document.querySelectorAll('[role=status]')].some(e=>
            e.getClientRects().length>0 && e.textContent.includes(text) &&
            e.textContent.includes('Your draft is unchanged'));
        """,expected))

    def start_position(episode):
        press((By.CSS_SELECTOR,f"button[aria-label='Edit position for {POSITION}']"))
        replace(EPISODE,episode)

    def queued(episode):
        return next((current for current in [state("queued-edit-read")]
              if current["rows"][0]["state"]["episode"]==episode),False)

    try:
        navigate("/options.html#history")
        older=driver.current_window_handle
        start_position(4)
        navigate("/options.html#history")
        start_position(6)
        press(SAVE)
        newer=wait.until(lambda _: queued(6))
        driver.switch_to.window(older)
        assert driver.find_element(*EPISODE).get_property("value")=="4"
        press(SAVE)
        if os.environ.get("EXPECT_OLD_HISTORY_EDIT_REVIEW")=="1":
            overwritten=wait.until(lambda _: queued(4))
            assert overwritten["jobs"]==2 and overwritten["receipts"]==0
            print(f"RED exact Firefox {driver.capabilities['browserVersion']}: "
                  "an older position draft overwrote the newer queued episode 6")
            return None

        def conflict_message():
            wait.until(lambda d: "Nothing was saved. Your draft is still here." in
                       d.find_element(By.TAG_NAME,"body").text)

        conflict_message()
        assert state("queued-edit-read")==newer
        assert driver.find_element(*EPISODE).get_property("value")=="4"
        assert not driver.find_element(*SAVE).is_enabled()
        press(REVIEW)
        reviewed_status("Episode 6")
        assert driver.find_element(*EPISODE).get_property("value")=="4"
        press(SAVE)
        approved=wait.until(lambda _: queued(4))
        assert approved["jobs"]==2 and approved["receipts"]==0
        assert approved["rows"][0]["resolved"]==baseline["rows"][0]["resolved"]
        assert approved["rows"][1]==newer["rows"][1]
        per_id=lambda info:{job["eventId"]:job for job in info["jobRows"]}
        assert per_id(approved)["queued-edit-mapped"]==per_id(newer)["queued-edit-mapped"]
        direct=per_id(approved)["queued-edit-ordinary"]
        assert direct["accountId"]=="synthetic-reviewed-account" and direct["backendId"]=="simkl"
        assert direct["attempts"]==0 and direct["nextAttemptAt"]>newer["rows"][0]["createdAt"]+1000

        # Metadata is a separate History write path sharing the same durable
        # review guard. It must not discard a newer local title/type.
        assert driver.execute_async_script("""
          const done=arguments[arguments.length-1],[id,title]=arguments[0],now=Date.now();
          const open=indexedDB.open('omniscrobbler-ledger');
          open.onerror=()=>done(false);
          open.onsuccess=()=>{
            const db=open.result, tx=db.transaction('events','readwrite');
            tx.objectStore('events').add({id,createdAt:now,status:'pending',attempts:0,delivered:{},
              destinationIds:[], resolutionPending:false,
              state:{connectorId:'generic-video',kind:'movie',rawTitle:title,
                url:'https://metadata-fixture.invalid/watch',capturedAt:now,paused:false,progress:1}});
            tx.oncomplete=()=>{db.close();done(true);};tx.onabort=()=>{db.close();done(false);};
          };
        """,[LOCAL_ID,LOCAL]) is True

        def metadata():
            data=driver.execute_async_script("""
              const done=arguments[arguments.length-1],id=arguments[0],
                open=indexedDB.open('omniscrobbler-ledger');
              open.onerror=()=>done(null);
              open.onsuccess=()=>{
                const db=open.result,t=db.transaction('events'),r=t.objectStore('events').get(id);
                t.oncomplete=()=>{db.close();done(r.result);};t.onabort=()=>{db.close();done(null);};
              };
            """,LOCAL_ID)
            return data

        def edit_title(value):
            press((By.XPATH,"//button[normalize-space()='Edit title/type']"))
            replace(TITLE,value)

        navigate("/options.html#history")
        old_meta=driver.current_window_handle
        edit_title("Uncommitted draft title")
        navigate("/options.html#history")
        edit_title("Newer saved title")
        press(SAVE_LOCAL)
        saved_meta=wait.until(lambda _:next((row for row in [metadata()] if row.get("resolved",{}).get("title")=="Newer saved title"),False))
        driver.switch_to.window(old_meta)
        press(SAVE_LOCAL)
        conflict_message()
        assert metadata()==saved_meta
        assert driver.find_element(*TITLE).get_property("value")=="Uncommitted draft title"
        press(REVIEW)
        reviewed_status("Current title: Newer saved title")
        assert driver.find_element(*TITLE).get_property("value")=="Uncommitted draft title"
        press(SAVE_LOCAL)
        last=wait.until(lambda _:next((row for row in [metadata()] if row.get("resolved",{}).get("title")=="Uncommitted draft title"),False))
        assert last["status"]=="pending" and last["destinationIds"]==[] and last["resolved"]["ids"]=={}
        assert state("queued-edit-read")==approved
        print(f"PASS installed Firefox {driver.capabilities['browserVersion']} history-edit-review: "
              "stale queued numbers and local metadata were refused, drafts kept, "
              "explicit re-review applied only the intended edits without delivery")
        return {"nativeCrossTab":True, "newerEpisodeAndQueuePreserved":True,"positionDraftKept":True,
                "freshPositionApproved":True,"destinationAccountPreserved":True,
                "unrelatedMappedOccurrencePreserved":True, "newerLocalMetadataPreserved":True,
                "metadataDraftKept":True,"freshMetadataApprovedLocally":True,
                "syntheticJobsNeverDue":True,"providerSends":0}
    finally:
        state("queued-edit-clear")
