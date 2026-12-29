"""Exercise real Preferences edits across two tabs of one disposable Firefox package."""
import json
import os

from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys

PANEL = "//details[summary/h2[normalize-space()='Scrobble thresholds']]"
VIDEO = "Video progress (%)"
DURATION = "Minimum video duration (seconds)"
READING = "Reading scroll depth (%)"
DWELL = "Reading dwell time (seconds)"


def run(driver, wait, navigate):
    def panel():
        return driver.find_element(By.XPATH, PANEL)

    def button(label):
        return panel().find_element(By.XPATH, ".//button[normalize-space()=" + json.dumps(label) + "]")

    def field(label):
        return panel().find_element(By.XPATH, ".//label[starts-with(normalize-space(),"
                                   + json.dumps(label) + ")]/input")

    def open_panel():
        wait.until(lambda d: d.find_element(By.XPATH, PANEL + "/summary")).send_keys(Keys.ENTER)
        wait.until(lambda d: button("Save thresholds").is_enabled())
        return driver.current_window_handle

    def editor():
        navigate("/options.html#preferences")
        return open_panel()

    def set_field(label, value):
        node = field(label)
        node.send_keys(Keys.CONTROL, "a")
        node.send_keys(Keys.BACKSPACE)
        node.send_keys(str(value))
        assert float(node.get_property("value")) == value

    def save(expected):
        button("Save thresholds").send_keys(Keys.ENTER)
        return wait.until(lambda d: next((elm.text for elm in panel().find_elements(
            By.CSS_SELECTOR, "[role=status],[role=alert]") if expected in elm.text), False))

    def values():
        return driver.execute_async_script("""
          const done=arguments[arguments.length-1];
          browser.storage.local.get('settings').then(v=>done(v.settings));
        """)

    editor()
    assert driver.execute_async_script("""
      const done=arguments[arguments.length-1];
      browser.storage.local.get('settings').then(({settings})=>browser.storage.local.set({
        settings:{...settings,thresholds:{videoThreshold:0.805,
          minDurationSeconds:60,readingThreshold:0.9,readingDwellSeconds:30},fixtureRetain:true}
      })).then(()=>done(true));
    """) is True
    first = editor()
    second = editor()
    assert first != second
    set_field(DWELL, 120)
    assert "apply to your next heartbeat" in save("Saved.")
    driver.switch_to.window(first)
    set_field(DURATION, 90)
    save("Saved.")
    expected = {"videoThreshold": 0.805, "minDurationSeconds": 90,
                "readingThreshold": 0.9, "readingDwellSeconds": 120}
    previous = values()
    if os.environ.get("EXPECT_OLD_THRESHOLD_OVERWRITE") == "1":
        assert previous["thresholds"] == {**expected, "videoThreshold": 0.81,
                                           "readingDwellSeconds": 30}, previous
        print(f"RED exact Firefox {driver.capabilities['browserVersion']}: stale video-duration save "
              "reset the other tab’s reading dwell from 120s to 30s and rounded 80.5% to 81%")
        return None
    assert previous["thresholds"] == expected and previous["fixtureRetain"] is True, previous
    assert float(field(DWELL).get_property("value")) == 120
    assert float(field(VIDEO).get_property("value")) == 80.5

    older = editor()
    newer = editor()
    assert older != newer
    set_field(VIDEO, 96)
    save("Saved.")
    assert values()["thresholds"] == {**expected, "videoThreshold": 0.96}
    driver.switch_to.window(older)
    set_field(VIDEO, 71)
    set_field(READING, 97)
    save("Thresholds changed in another tab. Nothing saved.")
    assert float(field(VIDEO).get_property("value")) == 71
    assert float(field(READING).get_property("value")) == 97
    assert values()["thresholds"] == {**expected, "videoThreshold": 0.96}

    button("Reload saved thresholds").send_keys(Keys.ENTER)
    wait.until(lambda d: float(field(VIDEO).get_property("value")) == 96
               and float(field(READING).get_property("value")) == 90)
    set_field(READING, 97)
    save("Saved.")
    expected = {**expected, "videoThreshold": 0.96, "readingThreshold": 0.97}
    assert values()["thresholds"] == expected

    driver.refresh()
    open_panel()
    assert [float(field(label).get_property("value")) for label in (VIDEO, DURATION, READING, DWELL)] == [
        96, 90, 97, 120]
    assert values()["thresholds"] == expected
    assert driver.execute_async_script("""
      const done=arguments[arguments.length-1];
      (async()=>{
        if ((await browser.permissions.getAll()).origins.length) return false;
        if ((await browser.scripting.getRegisteredContentScripts()).length) return false;
        const open=indexedDB.open('omniscrobbler-ledger');
        return await new Promise((ok,no)=>{
          open.onerror=()=>no(open.error);
          open.onsuccess=()=>{
            const db=open.result, names=['events','queue','receipts','sessions'];
            const tx=db.transaction(names), counts=names.map(n=>tx.objectStore(n).count());
            tx.onabort=()=>{db.close();no(tx.error);};
            tx.oncomplete=()=>{db.close();ok(counts.every(c=>c.result===0));};
          };
        });
      })().then(done,()=>done(false));
    """) is True
    return {"unrelatedThresholdsPreserved": True, "fractionalThresholdUnchanged": True,
            "conflictingEditDidNotWrite": True, "conflictingDraftPreserved": True,
            "explicitReloadAndSavePersisted": True, "noHistoryJobsReceiptsOrGrants": True}
