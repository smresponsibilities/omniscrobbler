"""Exercise alternate-source resume through the installed Options UI without opening links."""
from selenium.common.exceptions import TimeoutException
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.support.ui import Select

WORK = "Fixture linked series"
SHOW = "Fixture same-kind show"
ANIME = "Fixture newer anime"
OTHER = "Fixture unlinked show"
BASE = "https://www.youtube.com/watch?v=zzzzzzzzzzz"


def run(driver, wait, navigate):
    def control(tag, label):
        return wait.until(lambda d: d.find_element(By.XPATH, f"//{tag}[normalize-space()='{label}']"))

    def field(panel, label, tag):
        return panel.find_element(By.XPATH, f".//label[starts-with(normalize-space(),'{label}')]/{tag}")

    navigate("/options.html#journal")
    journal = driver.current_window_handle
    original_tabs = set(driver.window_handles)
    create_form = "//form[button[@type='submit' and normalize-space()='Add work']]"

    def ready_create_field(d, selector):
        for item in d.find_elements(By.XPATH, create_form + selector):
            if item.is_displayed() and item.is_enabled():
                return item
        return False

    title = wait.until(lambda d: ready_create_field(d, "//label[starts-with(normalize-space(),'Title')]/input"))
    title.send_keys(WORK)
    category = wait.until(lambda d: ready_create_field(d, "//select[@aria-label='Category']"))
    Select(category).select_by_value("series")
    wait.until(lambda d: ready_create_field(d, "/button[@type='submit']")).send_keys(Keys.ENTER)
    work_id = wait.until(lambda d: d.find_element(By.XPATH,
        f"//select[@aria-label='Select work']/option[starts-with(normalize-space(),'{WORK}')]")).get_attribute("value")
    assert driver.execute_async_script("""
      const done=arguments[arguments.length-1], now=Date.now();
      const opening=indexedDB.open('omniscrobbler-ledger');
      opening.onerror=()=>done(false);
      opening.onsuccess=()=>{
        const db=opening.result, tx=db.transaction(['events'],'readwrite'), events=tx.objectStore('events');
        const rows=[
          ['show','abcdefghijk',arguments[0],83],
          ['anime','bbbbbbbbbbb',arguments[1],271],
          ['show','ccccccccccc',arguments[2],995]
        ];
        rows.forEach(([kind,id,title,position],index)=>events.add({
          id:'alternate-fixture-'+id, createdAt:now+index, startedOnly:true, status:'pending',
          delivered:{}, attempts:0, state:{connectorId:'youtube',kind,rawTitle:title,
            url:'https://www.youtube.com/watch?v='+id,position,duration:1200,progress:position/1200,
            paused:true,capturedAt:now+index}
        }));
        tx.onabort=()=>{db.close();done(false);};
        tx.oncomplete=()=>{db.close();done(true);};
      };
    """, SHOW, ANIME, OTHER) is True

    for label in (SHOW, ANIME):
        navigate("/options.html#library")
        card = wait.until(lambda d: d.find_element(By.XPATH,
            f"//button[contains(@class,'title-row') and strong[normalize-space()='{label}']]"))
        card.send_keys(Keys.ENTER)
        summary = control("summary", "Link to a canonical Journal work")
        summary.send_keys(Keys.ENTER)
        link = summary.find_element(By.XPATH, "..")
        select = wait.until(lambda d: next((item for item in link.find_elements(By.TAG_NAME, "select")
                                           if item.is_enabled()), False))
        Select(select).select_by_value(work_id)
        link.find_element(By.XPATH, ".//button[normalize-space()='Save Journal link']").send_keys(Keys.ENTER)
        wait.until(lambda d: "Linked to Journal locally." in link.text)
        driver.close()
        driver.switch_to.window(journal)

    driver.refresh()
    summary = control("summary", "Resume this work")
    summary.send_keys(Keys.ENTER)
    panel = summary.find_element(By.XPATH, "..")
    field(panel, "Alternate source label", "input").send_keys("Explicit show mirror")
    Select(field(panel, "Alternate source kind", "select")).select_by_value("show")
    field(panel, "Alternate source URL", "input").send_keys(BASE + "&fixtureSecret=never-published")
    Select(field(panel, "Resume time equivalence", "select")).select_by_value("seconds")
    control("button", "Save alternate source").send_keys(Keys.ENTER)
    alternate = control("a", "Open alternate source")
    assert alternate.get_dom_attribute("href") == BASE, "A timestamp must not precede explicit source lookup"

    def source_urls():
        return [item.get_dom_attribute("href") for item in panel.find_elements(
            By.XPATH, ".//a[normalize-space()='Reopen original source']")]

    control("button", "Find linked sources (2)").send_keys(Keys.ENTER)
    wait.until(lambda d: len(source_urls()) == 2)
    assert source_urls() == [
        "https://www.youtube.com/watch?v=bbbbbbbbbbb&t=271",
        "https://www.youtube.com/watch?v=abcdefghijk&t=83",
    ], "Both exact linked sources must be visible, newest first; unlinked later History is excluded"
    matching_timestamp = alternate.get_dom_attribute("href") == BASE + "&t=83"

    navigate("/options.html#history")
    history = driver.current_window_handle
    delete_selector = f'button[aria-label="Delete {SHOW}"]'
    wait.until(lambda d: d.find_element(By.CSS_SELECTOR, delete_selector))
    driver.switch_to.window(journal)
    assert len(source_urls()) == 2, "Refocusing an unchanged Journal must not discard its evidence"
    assert (alternate.get_dom_attribute("href") == BASE + "&t=83") == matching_timestamp
    driver.switch_to.window(history)
    wait.until(lambda d: d.execute_script("return document.hasFocus()"),
               "History did not become foreground after the second tab switch")
    delete_control = driver.find_element(By.CSS_SELECTOR, delete_selector)
    driver.execute_script("""
      window.fixtureAlternateDeleteActivated=false;
      arguments[0].addEventListener('click', event => {
        window.fixtureAlternateDeleteActivated=event.isTrusted;
      }, {once:true});
    """, delete_control)
    delete_control.send_keys(Keys.ENTER)
    wait.until(lambda d: d.execute_script("return window.fixtureAlternateDeleteActivated"),
               "The visible History control did not receive a trusted keyboard click")
    wait.until(lambda d: not d.find_elements(By.CSS_SELECTOR, f'button[aria-label="Delete {SHOW}"]'))
    driver.switch_to.window(journal)
    try:
        wait.until(lambda d: not source_urls() and alternate.get_dom_attribute("href") == BASE,
                   "An already-open Journal must retire deleted History metadata and its timestamp")
        invalidated = True
    except TimeoutException:
        invalidated = False
    assert matching_timestamp and invalidated, (
        "Alternate resume policy", {"matchingKindTimestamp":matching_timestamp,
                                     "crossTabDeletionInvalidatedSources":invalidated}
    )

    control("button", "Find linked sources (2)").send_keys(Keys.ENTER)
    wait.until(lambda d: len(source_urls()) == 1)
    assert source_urls()[0].endswith("v=bbbbbbbbbbb&t=271")
    assert alternate.get_dom_attribute("href") == BASE, "An incompatible source must never lend its timestamp"
    assert set(driver.window_handles) == original_tabs | {history}
    payload = driver.execute_async_script("""
      const done=arguments[arguments.length-1], opening=indexedDB.open('omniscrobbler-ledger');
      opening.onerror=()=>done(null);
      opening.onsuccess=()=>{
        const db=opening.result, tx=db.transaction(['events','queue','receipts'],'readonly');
        const counts=['events','queue','receipts'].map(k=>tx.objectStore(k).count());
        tx.onabort=()=>{db.close();done(null);};
        tx.oncomplete=async()=>{
          db.close();
          const stored=await browser.storage.local.get('work-resume:alternates:v1');
          const maps=Object.values(stored['work-resume:alternates:v1']??{});
          const permissions=await browser.permissions.getAll();
          done({counts:counts.map(r=>r.result),urls:maps.map(m=>m.url),
                origins:permissions.origins??[]});
        };
      };
    """)
    assert payload == {"counts":[2,0,0],"urls":[BASE],"origins":[]}, payload
    return {"matchingKindTimestamp":True, "crossTabDeletionInvalidatedSources":True,
            "trustedHistoryDeleteActivated":True,
            "incompatibleTimestampRejected":True, "savedAlternateKept":True,
            "noHostGrants":True, "remainingHistoryRows":2}

