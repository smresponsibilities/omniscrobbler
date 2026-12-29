"""Installed Sites: a newer local-only policy cannot be overwritten from a stale form."""
import json
import os

from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.support.ui import Select

MAIN = "https://private-series.invalid"
PEER = "https://private-series.invalid:8443"
PANEL = "//details[summary[normalize-space()='Site-specific tracking and routing']]"


def run(driver, wait, navigate):
    def panel():
        return driver.find_element(By.XPATH, PANEL)

    def field(label, tag="input"):
        return panel().find_element(By.XPATH, ".//label[starts-with(normalize-space(),"
                                    + json.dumps(label) + ")]/" + tag)

    def button(label):
        return panel().find_element(By.XPATH, ".//button[normalize-space()=" + json.dumps(label) + "]")

    def row_button(origin, label):
        return panel().find_element(By.XPATH, ".//div[p[starts-with(normalize-space(),"
                                    + json.dumps(origin + " ·", ensure_ascii=False) + ")]]"
                                    + "//button[normalize-space()=" + json.dumps(label) + "]")

    def open_panel():
        wait.until(lambda d: d.find_element(By.XPATH, PANEL + "/summary")).send_keys(Keys.ENTER)
        wait.until(lambda d: button("Save site policy").is_enabled())
        return driver.current_window_handle

    def editor():
        navigate("/options.html#sites")
        return open_panel()

    def input_value(label, value):
        element = field(label)
        element.send_keys(Keys.CONTROL, "a")
        element.send_keys(Keys.BACKSPACE)
        element.send_keys(str(value))
        assert element.get_property("value") == str(value)

    def select_mode(value):
        select = Select(field("Automatic destinations", "select"))
        select.select_by_value(value)
        assert select.first_selected_option.get_attribute("value") == value

    def notice(expected):
        return wait.until(lambda d: next((elm.text for elm in panel().find_elements(
            By.CSS_SELECTOR, "[role=status],[role=alert]") if expected in elm.text), False))

    def save(expected):
        button("Save site policy").send_keys(Keys.ENTER)
        return notice(expected)

    def stored():
        return driver.execute_async_script("""
          const done=arguments[arguments.length-1];
          browser.storage.local.get('site-policy:v1').then(v=>done(v['site-policy:v1']??[]));
        """)

    def policies():
        return {entry["origin"]: entry for entry in stored()}

    editor()
    input_value("Site URL", MAIN)
    save("Saved for future")
    peer_tab = editor()
    input_value("Site URL", PEER)
    select_mode("local")
    save("Saved for future")
    peer_before = policies()[PEER]
    assert peer_before["destinations"] == []

    stale = editor()
    row_button(MAIN, "Edit policy").send_keys(Keys.ENTER)
    assert field("Automatic destinations", "select").get_property("value") == "inherit"
    removal = editor()
    assert row_button(MAIN, "Remove policy").is_enabled()
    keeper = editor()
    assert len({stale, removal, keeper, peer_tab}) == 4
    row_button(MAIN, "Edit policy").send_keys(Keys.ENTER)
    select_mode("local")
    save("Saved for future")
    local = policies()[MAIN]
    assert local["destinations"] == [] and policies()[PEER] == peer_before
    driver.switch_to.window(stale)
    input_value("Stricter reading dwell seconds", 120)
    if os.environ.get("EXPECT_OLD_SITE_POLICY_OVERWRITE") == "1":
        save("Saved for future")
        assert policies()[MAIN].get("destinations") is None
        assert policies()[MAIN]["thresholds"]["readingDwellSeconds"] == 120
        assert policies()[PEER] == peer_before
        print(f"RED exact Firefox {driver.capabilities['browserVersion']}: stale Sites "
              "dwell-only edit replaced Local only with inherited provider routing")
        return None

    conflict = "Site policy changed in another tab. Nothing was changed."
    save(conflict)
    assert policies()[MAIN] == local and policies()[PEER] == peer_before
    assert field("Stricter reading dwell seconds").get_property("value") == "120"
    assert field("Site URL").get_property("readOnly")

    driver.switch_to.window(removal)
    row_button(MAIN, "Remove policy").send_keys(Keys.ENTER)
    notice(conflict)
    assert policies()[MAIN] == local and policies()[PEER] == peer_before

    duplicate = editor()
    input_value("Site URL", MAIN + "/watch#fixture")
    save(conflict)
    assert policies()[MAIN] == local and policies()[PEER] == peer_before
    assert field("Site URL").get_property("value") == MAIN + "/watch#fixture"

    driver.switch_to.window(stale)
    row_button(MAIN, "Edit policy").send_keys(Keys.ENTER)
    assert field("Automatic destinations", "select").get_property("value") == "local"
    input_value("Stricter reading dwell seconds", 120)
    save("Saved for future")
    saved = policies()[MAIN]
    assert saved["destinations"] == [] and saved["thresholds"]["readingDwellSeconds"] == 120
    assert policies()[PEER] == peer_before

    driver.refresh()
    open_panel()
    assert policies()[MAIN] == saved and policies()[PEER] == peer_before
    row_button(MAIN, "Edit policy").send_keys(Keys.ENTER)
    assert field("Automatic destinations", "select").get_property("value") == "local"
    assert field("Stricter reading dwell seconds").get_property("value") == "120"
    row_button(MAIN, "Remove policy").send_keys(Keys.ENTER)
    notice("Site now inherits global settings.")
    assert policies() == {PEER: peer_before}
    driver.refresh()
    open_panel()
    assert policies() == {PEER: peer_before}
    assert driver.execute_async_script("""
      const done=arguments[arguments.length-1];
      (async()=>{
        if ((await browser.permissions.getAll()).origins.length) return false;
        if ((await browser.scripting.getRegisteredContentScripts()).length) return false;
        return await new Promise((ok,no)=>{
          const open=indexedDB.open('omniscrobbler-ledger');
          open.onerror=()=>no(open.error);
          open.onsuccess=()=>{
            const db=open.result, names=['events','sessions','queue','receipts'];
            const tx=db.transaction(names), counts=names.map(n=>tx.objectStore(n).count());
            tx.onabort=()=>{db.close();no(tx.error);};
            tx.oncomplete=()=>{db.close();ok(counts.every(r=>r.result===0));};
          };
        });
      })().then(done,()=>done(false));
    """) is True
    return {"localOnlySurvivedStaleSave": True, "localOnlySurvivedStaleRemove": True,
            "existingOriginSurvivedDuplicateCreate": True, "staleDraftPreserved": True,
            "freshReviewPersisted": True, "freshExplicitRemovalPersisted": True,
            "otherPortPreserved": True, "noHistoryJobsReceiptsOrGrants": True}
