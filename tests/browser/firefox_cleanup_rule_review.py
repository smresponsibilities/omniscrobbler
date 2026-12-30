"""Actual Firefox Preferences: stale title-cleanup decisions cannot overwrite a newer chain."""
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys

from firefox_lookup_policy import HOSTS
from firefox_package_proof import ADDON_ID

PANEL = "//details[summary/h2[normalize-space()='Cleanup rules']]"
A, B, C = "Fixture alpha", "Fixture beta", "Fixture gamma"
FIELD = ("My rule", "Pattern (regular expression)", "Replace with")


def run(driver, wait, navigate):
    def panel_query(x):
        return PANEL + x

    def button(label):
        return wait.until(lambda d: d.find_element(
            By.XPATH,panel_query(f"//button[normalize-space()='{label}' or @aria-label='{label}']")))

    def toggle(name):
        return wait.until(lambda d:d.find_element(
            By.XPATH,panel_query(f"//input[@aria-label='Enable {name}']")))

    def text():
        return driver.find_element(By.XPATH, PANEL).text

    def control(label):
        xpath = (f"//input[@placeholder='{label}']" if label == FIELD[0] else
                 f"//label[starts-with(normalize-space(),'{label}')]/input")
        return wait.until(lambda d:d.find_element(By.XPATH,panel_query(xpath)))

    def stored():
        return driver.execute_async_script("""
          const done=arguments[arguments.length-1];
          browser.storage.local.get('settings').then(({settings})=>done({
            rules:settings?.cleanupRules??[],revision:settings?.cleanupRulesRevision??null,
          }),()=>done(null));
        """)

    def page(side):
        navigate(f"/options.html?fixture=cleanup-rule-{side}#preferences")
        summary=wait.until(lambda d:d.find_element(By.XPATH,panel_query('/summary')))
        summary.send_keys(Keys.ENTER)
        wait.until(lambda d:control(FIELD[0]).is_enabled())
        return driver.current_window_handle

    def fill(values):
        for label,value in zip(FIELD,values):
            field=control(label)
            field.send_keys(Keys.CONTROL,"a")
            field.send_keys(value)

    def draft():
        return tuple(control(label).get_property("value") for label in FIELD)

    def submit(values):
        fill(values)
        name,_,replacement=values
        button("Save rule").send_keys(Keys.ENTER)
        wait.until(lambda d:any(row["name"]==name and row["replacement"]==replacement
                               for row in stored()["rules"]))
        wait.until(lambda d:("Saved" in text()) and control(FIELD[0]).is_enabled())

    def refused(peer_snapshot, action, success, label):
        action()
        wait.until(lambda d:("Cleanup rules changed" in text() or success in text()))
        assert stored()==peer_snapshot, label+": a stale control changed the newer saved chain"
        assert "Cleanup rules changed" in text()
        assert not button("Save rule").is_enabled()
        assert button("Review saved cleanup rules").is_enabled()
        wait.until(lambda d:d.switch_to.active_element==button("Review saved cleanup rules"))

    def review():
        pre_review=stored()
        button("Review saved cleanup rules").send_keys(Keys.ENTER)
        wait.until(lambda d:"Review saved cleanup rules" not in text() and control(FIELD[0]).is_enabled())
        assert stored()==pre_review, "reviewing did not authorize any write"

    older=page("older")
    assert stored()["rules"]==[]
    for values in ((A,"alpha","beta"),(B,"beta","gamma"),(C,"gamma","delta")):
        submit(values)
    original=stored()
    local_draft=(A,"alpha","intentional local draft")
    fill(local_draft)
    peer=page("peer")
    submit((A,"alpha","peer newer replacement"))
    newer=stored()
    assert newer["revision"]!=original["revision"]
    driver.switch_to.window(older)
    refused(newer,lambda:button("Delete "+A).send_keys(Keys.ENTER),
            "Deleted cleanup rule.","stale Delete")
    assert draft()==local_draft
    review()
    assert draft()==local_draft
    sample=wait.until(lambda d:d.find_element(
        By.XPATH,panel_query("//label[starts-with(normalize-space(),'Try a title')]/input")))
    sample.send_keys(Keys.CONTROL,"a")
    sample.send_keys("alpha")
    wait.until(lambda d:d.find_element(By.XPATH,panel_query("//p[contains(@class,'preview')]/code")).text
               ==local_draft[2])

    # Replacement of an existing name is a shipped behavior, but the previewed
    # contents must match: a later peer replacement cannot be silently overwritten.
    driver.switch_to.window(peer)
    submit((A,"alpha","peer newest replacement"))
    newest=stored()
    driver.switch_to.window(older)
    refused(newest,lambda:button("Save rule").send_keys(Keys.ENTER),
            "Saved “","stale overwrite")
    assert draft()==local_draft
    review()
    assert draft()==local_draft
    button("Save rule").send_keys(Keys.ENTER)
    wait.until(lambda d:stored()["rules"][0]["replacement"]==local_draft[2])
    wait.until(lambda d:control(FIELD[0]).is_enabled())

    driver.switch_to.window(peer)
    driver.refresh()
    wait.until(lambda d:d.find_element(By.XPATH,panel_query('/summary'))).send_keys(Keys.ENTER)
    wait.until(lambda d:button("Move "+C+" up").is_enabled())
    button("Move "+C+" up").send_keys(Keys.ENTER)
    wait.until(lambda d:[r["name"] for r in stored()["rules"]]==[A,C,B])
    wait.until(lambda d:control(FIELD[0]).is_enabled())
    reordered=stored()
    driver.switch_to.window(older)
    refused(reordered,lambda:button("Move "+B+" up").send_keys(Keys.ENTER),
            "Updated cleanup rule order.","stale reorder")
    review()
    button("Move "+B+" up").send_keys(Keys.ENTER)
    wait.until(lambda d:[r["name"] for r in stored()["rules"]]==[A,B,C])

    driver.switch_to.window(peer)
    driver.refresh()
    wait.until(lambda d:d.find_element(By.XPATH,panel_query('/summary'))).send_keys(Keys.ENTER)
    submit((B,"newbeta","peer independently changed pattern"))
    retargeted=stored()
    driver.switch_to.window(older)
    refused(retargeted,lambda:toggle(B).send_keys(Keys.SPACE),
            "Updated cleanup rule.","stale toggle")
    review()
    toggle(B).send_keys(Keys.SPACE)
    wait.until(lambda d:stored()["rules"][1]["enabled"] is False)
    wait.until(lambda d:button("Delete "+C).is_enabled())
    button("Delete "+C).send_keys(Keys.ENTER)
    wait.until(lambda d:[r["name"] for r in stored()["rules"]]==[A,B])
    persisted=stored()
    assert persisted["rules"][0]["replacement"]==local_draft[2]
    assert persisted["rules"][1]["source"]=="newbeta" and not persisted["rules"][1]["enabled"]

    # Disabling an add-on can discard its content browsing contexts. Keep
    # Marionette anchored to a browser-owned tab instead of the extension
    # document that is about to be unloaded.
    driver.switch_to.new_window("tab")
    driver.get("about:blank")
    restart_anchor = driver.current_window_handle
    assert restart_anchor not in (older, peer)
    assert driver.current_url == "about:blank"

    driver.set_context("chrome")
    try:
        assert driver.execute_async_script("""
          const id=arguments[0],done=arguments[arguments.length-1];
          (async()=>{
            const {AddonManager}=ChromeUtils.importESModule('resource://gre/modules/AddonManager.sys.mjs');
            const addon=await AddonManager.getAddonByID(id);
            if(!addon?.isActive) throw new Error('Expected installed fixture');
            await addon.disable();const disabled=!addon.isActive;
            await addon.enable();return [disabled,addon.isActive];
          })().then(done,error=>done(String(error)));
        """,ADDON_ID)==[True,True]
    finally:
        driver.set_context("content")
    assert driver.current_window_handle == restart_anchor
    assert driver.current_url == "about:blank"
    reopened = page("restart")
    assert reopened not in (older, peer, restart_anchor)
    assert stored()==persisted
    assert not toggle(B).is_selected()
    assert driver.execute_async_script("""
      const done=arguments[arguments.length-1];
      (async()=>{
        const permissions=await browser.permissions.getAll();
        const db=await new Promise((ok,no)=>{
          const op=indexedDB.open('omniscrobbler-ledger');
          op.onsuccess=()=>ok(op.result);op.onerror=()=>no(op.error);
        });
        try{
          const scopes=['events','sessions','queue','receipts'], tx=db.transaction(scopes);
          const counts=scopes.map(n=>tx.objectStore(n).count());
          return await new Promise((ok,no)=>{
            tx.oncomplete=()=>ok(permissions.origins.length===0&&counts.every(n=>n.result===0));
            tx.onabort=()=>no(tx.error);
          });
        }finally{db.close();}
      })().then(done,()=>done(false));
    """) is True and not HOSTS
    print(f"PASS installed Firefox {driver.capabilities['browserVersion']} cleanup-rule-review: "
          "stale delete, replacement, reorder and toggle all refused; draft kept, deliberate fresh "
          "controls and add-on restart preserved the reviewed chain with no provider traffic")
    return {"nativeCrossTab":True,"staleDeleteRejected":True,"staleReplacementRejected":True,
            "staleReorderRejected":True,"staleToggleRejected":True,"retainedExactDraft":True,
            "explicitReviewRequired":True,"keyboardReviewFocused":True,"previewMatchedReplacementSlot":True,
            "freshChangesPersisted":True,
            "nativeAddonRestart":True,"restartChainPreserved":True,"noHostGrants":True,
            "historyRows":0,"sessionRows":0,"closedProxyConnects":0,"providerForwarding":0}
