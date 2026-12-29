"""Prove that other History editor buttons cannot replace an open local draft."""
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.support.ui import Select

from firefox_lookup_policy import HOSTS
from firefox_package_proof import ADDON_ID


def run(driver, wait, navigate):
    navigate("/options.html?fixture=manual-history-draft#history")

    def named(label):
        return wait.until(lambda d: d.find_element(By.CSS_SELECTOR, f'[aria-label="{label}"]'))

    def button(label):
        return wait.until(lambda d: d.find_element(By.XPATH, f"//button[normalize-space()='{label}']"))

    def title():
        return named("Manual title")

    def replace(node, value):
        node.send_keys(Keys.CONTROL, "a")
        node.send_keys(value)

    def focused_title():
        wait.until(lambda d: d.switch_to.active_element.get_attribute("aria-label") == "Manual title")

    def snapshot():
        output = driver.execute_async_script("""
          const done=arguments[arguments.length-1];
          const open=indexedDB.open('omniscrobbler-ledger');
          open.onerror=()=>done({error:String(open.error)});
          open.onsuccess=()=>{
            const db=open.result,tx=db.transaction(['events','queue','receipts','sessions']);
            const events=tx.objectStore('events').getAll();
            const counts=['queue','receipts','sessions'].map(name=>tx.objectStore(name).count());
            tx.onabort=()=>{db.close();done({error:String(tx.error)});};
            tx.oncomplete=async()=>{
              db.close(); const permissions=await browser.permissions.getAll();
              done({rows:events.result, counts:counts.map(result=>result.result),
                origins:permissions.origins??[]});
            };
          };
        """)
        assert "error" not in output, output
        return output

    def save(expected):
        button("Save manual entry").send_keys(Keys.ENTER)
        wait.until(lambda d: not d.find_elements(By.CSS_SELECTOR, ".manual-entry"))
        return named("Edit manual entry for " + expected)

    def open_add():
        button("Add manual entry").send_keys(Keys.ENTER)
        focused_title()

    def attempted_switch(control, name, active_form, exact_title):
        control.send_keys(Keys.ENTER)
        focused_title()
        actual = title().get_property("value")
        active = driver.find_element(By.CSS_SELECTOR, ".manual-entry").get_attribute("aria-label")
        assert (actual, active) == (exact_title, active_form), (
            f"{name}: open form or typed title was replaced; "
            f"wanted {(exact_title, active_form)!r}, got {(actual, active)!r}"
        )
        wait.until(lambda d: any("Finish or cancel the open manual entry" in note.text
                                 for note in d.find_elements(By.CSS_SELECTOR, '[role="status"]')))

    one, two = "Fixture first item", "Fixture second item"
    third = "Fixture exact draft new title"
    renamed = "Fixture exact draft edited title"
    for item in (one, two):
        open_add()
        title().send_keys(item)
        save(item)
    baseline = snapshot()
    assert len(baseline["rows"]) == 2 and baseline["counts"] == [0, 0, 0]

    open_add()
    title().send_keys(third)
    Select(named("Manual media type")).select_by_value("manga")
    named("Manual chapter").send_keys("8.5")
    attempted_switch(named("Edit manual entry for " + one), "Add → Edit",
                     "Add manual History entry", third)
    assert named("Manual chapter").get_property("value") == "8.5"
    assert button("Add manual entry").get_attribute("aria-expanded") == "true"
    assert named("Edit manual entry for " + one).get_attribute("aria-expanded") == "false"
    assert snapshot() == baseline, "another editor activation wrote data"
    save(third)
    added = snapshot()
    original = {r["state"]["rawTitle"]: r for r in added["rows"]}
    assert original[third]["state"]["chapter"] == 8.5

    named("Edit manual entry for " + one).send_keys(Keys.ENTER)
    focused_title()
    replace(title(), renamed)
    attempted_switch(named("Edit manual entry for " + two), "Edit → Edit",
                     "Edit manual History entry", renamed)
    attempted_switch(button("Add manual entry"), "Edit → Add",
                     "Edit manual History entry", renamed)
    assert named("Edit manual entry for " + one).get_attribute("aria-expanded") == "true"
    assert named("Edit manual entry for " + two).get_attribute("aria-expanded") == "false"
    assert button("Add manual entry").get_attribute("aria-expanded") == "false"
    assert snapshot() == added
    control = save(renamed)
    wait.until(lambda d: d.switch_to.active_element.get_attribute("aria-label")
               == control.get_attribute("aria-label"))
    final = snapshot()
    rows = {r["state"]["rawTitle"]: r for r in final["rows"]}
    assert len(rows) == 3 and rows[renamed]["id"] == original[one]["id"]
    assert rows[third] == original[third] and rows[two] == original[two]

    # Explicit Cancel really leaves the draft and re-enables a deliberate editor switch.
    control.send_keys(Keys.ENTER)
    focused_title()
    replace(title(), "Uncommitted intentional cancel")
    button("Cancel").send_keys(Keys.ENTER)
    wait.until(lambda d: d.switch_to.active_element.get_attribute("aria-label")
               == "Edit manual entry for " + renamed)
    named("Edit manual entry for " + two).send_keys(Keys.ENTER)
    focused_title()
    assert title().get_property("value") == two
    button("Cancel").send_keys(Keys.ENTER)
    assert snapshot() == final

    driver.set_context("chrome")
    try:
        assert driver.execute_async_script("""
          const id=arguments[0],done=arguments[arguments.length-1];
          (async()=>{
            const {AddonManager}=ChromeUtils.importESModule('resource://gre/modules/AddonManager.sys.mjs');
            const addon=await AddonManager.getAddonByID(id);
            if (!addon?.isActive) throw new Error('Installed add-on inactive');
            await addon.disable();
            const disabled=!addon.isActive;
            await addon.enable();
            return [disabled,addon.isActive];
          })().then(done,error=>done(String(error)));
        """, ADDON_ID) == [True, True]
    finally:
        driver.set_context("content")
    navigate("/options.html?fixture=manual-history-draft-after-restart#history")
    named("Edit manual entry for " + renamed)
    assert not driver.find_elements(By.CSS_SELECTOR, ".manual-entry")
    assert snapshot() == final and final["counts"] == [0, 0, 0]
    assert not final["origins"] and not HOSTS, "fixture unexpectedly obtained a host grant or attempted a connection"
    print(f"PASS installed Firefox {driver.capabilities['browserVersion']} manual-history-draft: "
          "three keyboard editor switches kept exact drafts, no retargeting or implicit writes, "
          "explicit Save/Cancel and native add-on restart preserved exactly three local rows")
    return {"addDraftRetained": True, "editDraftRetained": True, "threeKeyboardSwitchesBlocked": True,
            "focusReturnedToDraft": True, "activeEditorIdentified": True, "noUnintendedWrite": True,
            "explicitSaveAndCancel": True, "unrelatedRowsUnchanged": True,
            "nativeAddonRestart": True, "persistedLocalRows": 3, "sessionRows": 0,
            "noHostGrants": True, "closedProxyConnects": 0, "providerForwarding": 0}
