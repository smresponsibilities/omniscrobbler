"""Reproduce local observed music deletion while its actual storage lock is held."""
import os

from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.support import expected_conditions as EC

KEY = "music-capture:v1"
IMPORT = "imports:listenbrainz:v1"
BARRIER = "fixture-music-clear-writer"
CLEAR = "Clear observed music…"
OLD = "First fixture segment"
NEW = "Later fixture segment"


def run(driver, wait, navigate):
    def button():
        return wait.until(lambda d: d.find_element(
            By.XPATH, "//button[normalize-space()='Clear observed music…']"))

    def shown(text):
        return wait.until(lambda d: text in d.find_element(By.TAG_NAME, "body").text)

    def snapshot():
        return driver.execute_async_script("""
          const done=arguments[arguments.length-1], keys=arguments[0];
          browser.storage.local.get(keys).then(done);
        """, [KEY, IMPORT, BARRIER, "settings"])

    def open_ready_journal():
        navigate("/options.html#journal")
        # Marionette can report the requested URL before the extension document and API are ready.
        wait.until(lambda d: d.execute_script(
            "return document.readyState === 'complete' && "
            "globalThis.browser?.runtime?.id === 'omniscrobbler@shivammahajan.com' && "
            "Boolean(globalThis.browser?.storage?.local);"
        ))

    open_ready_journal()
    reader = driver.current_window_handle
    assert driver.execute_async_script("""
      const done=arguments[arguments.length-1], [key,importKey]=arguments[0], at=Date.now();
      const row={id:'fixture-first',videoId:'ABCDEFGHIJK',title:'First fixture segment',
        artist:'Synthetic artist',duration:160,observedSeconds:85,listenedAt:at};
      browser.storage.local.get('settings').then(({settings})=>browser.storage.local.set({
        [key]:{version:1,sessions:{},listens:[row]},
        [importKey]:[{fixture:'separate imported data'}],settings:{...settings,musicCapture:false},
      })).then(()=>done(true));
    """, [KEY, IMPORT]) is True
    shown(OLD)
    before = snapshot()
    assert len(before[KEY]["listens"]) == 1 and before["settings"]["musicCapture"] is False
    open_ready_journal()
    writer = driver.current_window_handle
    assert writer != reader
    assert driver.execute_async_script("""
      const done=arguments[arguments.length-1], [key,barrier]=arguments[0];
      const name='omni:storage:'+key;
      navigator.locks.request(name,async()=>{
        done(true);
        const end=Date.now()+15000;
        while(Date.now()<end && !(await navigator.locks.query()).pending.some(x=>x.name===name))
          await new Promise(r=>setTimeout(r,30));
        if(!(await navigator.locks.query()).pending.some(x=>x.name===name)){
          await browser.storage.local.set({[barrier]:'did-not-observe-clear'});
          return;
        }
        const value=(await browser.storage.local.get(key))[key];
        const now=Date.now();
        const row={id:'fixture-later',videoId:'BCDEFGHIJKL',title:'Later fixture segment',
          artist:'Synthetic artist',duration:170,observedSeconds:90,listenedAt:now};
        await browser.storage.local.set({[key]:{...value,listens:[row,...value.listens]},
          [barrier]:'later-observation-committed-before-clear'});
      });
    """, [KEY, BARRIER]) is True
    driver.switch_to.window(reader)
    button().send_keys(Keys.ENTER)
    first = wait.until(EC.alert_is_present())
    assert "Imported music history remains unchanged." in first.text
    first.accept()

    old = os.environ.get("EXPECT_OLD_MUSIC_CLEAR_LOSS") == "1"
    shown("Local observed music cleared." if old else
          "Observed music changed. Review the latest listens before clearing.")
    raced = snapshot()
    assert raced[BARRIER] == "later-observation-committed-before-clear"
    assert raced[IMPORT] == before[IMPORT]
    if old:
        assert KEY not in raced
        print(f"RED exact Firefox {driver.capabilities['browserVersion']}: confirmed music clear "
              "deleted a new completed observation committed ahead of its storage transaction")
        return None

    assert [row["title"] for row in raced[KEY]["listens"]] == [NEW, OLD]
    shown("2 locally observed listens")

    button().send_keys(Keys.ENTER)
    cancel = wait.until(EC.alert_is_present())
    assert "2" in cancel.text
    cancel.dismiss()
    assert snapshot() == raced

    button().send_keys(Keys.ENTER)
    second = wait.until(EC.alert_is_present())
    assert "2" in second.text
    second.accept()
    shown("Local observed music cleared.")
    shown("0 locally observed listens")
    driver.refresh()
    shown("0 locally observed listens")
    final = snapshot()
    assert KEY not in final and final[IMPORT] == before[IMPORT]
    assert final["settings"]["musicCapture"] is False
    assert driver.execute_async_script("""
      const done=arguments[arguments.length-1];
      Promise.all([browser.permissions.getAll(),browser.scripting.getRegisteredContentScripts()])
        .then(([p,s])=>done(!p.origins.length && !s.length));
    """) is True
    return {"lateObservationRetained": True, "originalObservationRetained": True,
            "cancelPreservedBoth": True, "freshCountedClearPersisted": True,
            "importedDataPreserved": True, "captureStayedDisabled": True,
            "noHostGrantsOrScripts": True}
