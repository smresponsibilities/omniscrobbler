"""Exact installed first-use route: at narrow sizes, find one approved site without permission drift."""
import json
import os
from pathlib import Path
from selenium.webdriver.common.action_chains import ActionChains
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys

from firefox_bidi import MainRealm
from firefox_lookup_policy import HOSTS, RELEASE_FIRST

SITE = "*://*.youtube.com/*"
FINDER = 'input[aria-label="Filter preloaded sites"]'


def run(driver, wait, navigate):
    RELEASE_FIRST.set()

    def button(text):
        return wait.until(lambda d:next((node for node in d.find_elements(By.XPATH,
            "//button[normalize-space()="+json.dumps(text)+"]")
            if node.is_displayed() and node.is_enabled()),False),text)

    def screenshot(name):
        destination=os.environ.get("E2_SITE_FIRST_USE_VISUAL_DIR")
        if destination:
            path=Path(destination)
            path.mkdir(exist_ok=True,parents=True)
            assert driver.save_screenshot(str(path/(name+".png")))

    def evaluate(source,route="#sites"):
        realm=MainRealm(driver,route)
        try:
            return realm.evaluate(source)
        finally:
            realm.close()

    def await_focus(selector):
        wait.until(lambda d:d.execute_script(
            "return document.activeElement?.matches(arguments[0]);",selector))

    def viewport(width,height):
        # Firefox refuses BiDi setViewport on extension documents. Use actual tab zoom
        # and a real outer browser window, then verify the CSS viewport independently.
        driver.set_window_rect(width=width*2,height=height*2+80)
        assert evaluate("(async()=>{const t=await browser.tabs.getCurrent();await browser.tabs.setZoom(t.id,2);return (await browser.tabs.getZoom(t.id))===2;})()") is True
        for _ in range(4):
            measured=json.loads(evaluate("JSON.stringify({width:innerWidth,height:innerHeight})"))
            if measured=={"width":width,"height":height}: return
            outer=driver.get_window_rect()
            driver.set_window_rect(width=outer["width"]+(width-measured["width"])*2,
                                   height=outer["height"]+(height-measured["height"])*2)
        raise AssertionError(("Unexpected Firefox viewport at 200% browser zoom",width,height,measured))

    def layout():
        return json.loads(evaluate("""JSON.stringify((()=>{
          const finder=document.querySelector('input[aria-label="Filter preloaded sites"]');
          const bound=finder.getBoundingClientRect();
          const catalog=finder.closest('section');
          const advanced=[...document.querySelectorAll('summary')].filter(n=>
            ['Site-specific tracking and routing','Custom video / reader connector wizard'].includes(n.textContent.trim()));
          return {width:innerWidth,height:innerHeight,spread:document.documentElement.scrollWidth,
            top:bound.top,bottom:bound.bottom,scrollY,advancedAfter:advanced.length===2 &&
              advanced.every(el=>!!(catalog.compareDocumentPosition(el)&Node.DOCUMENT_POSITION_FOLLOWING))};
        })())"""))

    def permissions():
        return json.loads(evaluate("""(async()=>{
          const pattern='*://*.youtube.com/*';
          const [grants,registrations,data]=await Promise.all([
            browser.permissions.getAll(),browser.scripting.getRegisteredContentScripts(),
            browser.storage.local.get('trackedSiteIntent'),
          ]);
          return JSON.stringify({origins:[...(grants.origins??[])].sort(),
            present:registrations.some((row)=>row.id===pattern),
            intent:(data.trackedSiteIntent??[]).includes(pattern)});
        })()"""))

    def consent(allow):
        driver.set_context("chrome")
        try:
            def owned(d):
                return d.execute_script("""
                  const selected=gBrowser.selectedBrowser,id='addon-webext-permissions';
                  const notification=PopupNotifications.getNotification(id,selected);
                  const panel=PopupNotifications.panel;
                  const rows=[...panel.children].filter(node=>node.getAttribute('popupid')===id&&!node.hidden);
                  const entry=rows[0];
                  return Boolean(notification?.browser===selected&&panel.state==='open'&&rows.length===1&&
                    selected.currentURI.spec.endsWith('/options.html#sites')&&
                    entry.getAttribute('name')==='OmniScrobbler'&&
                    entry.getAttribute('icon')===arguments[0]+'/icon/32.png'&&
                    entry.button?.label==='Allow'&&entry.secondaryButton?.label==='Deny'&&
                    entry.querySelector('#addon-webext-perm-list-required')?.textContent.includes('youtube.com'));
                """,extension)
            wait.until(owned,"Expected the browser-owned YouTube permission prompt for the exact extension")
            selector=("#addon-webext-permissions-notification "+
                (".popup-notification-primary-button" if allow else ".popup-notification-secondary-button"))
            target=wait.until(lambda d:next((node for node in d.find_elements(By.CSS_SELECTOR,selector)
                if node.is_displayed() and node.is_enabled()),False))
            target.send_keys(Keys.SPACE)
            wait.until(lambda d:d.execute_script("return PopupNotifications.panel.state==='closed'"))
        finally:
            driver.set_context("content")
        wait.until(lambda _:permissions()==(granted if allow else empty))

    empty={"origins":[],"present":False,"intent":False}
    granted={"origins":[SITE],"present":True,"intent":True}
    navigate("/popup.html")
    extension=driver.current_url.removesuffix("/popup.html")
    open_before=set(driver.window_handles)
    button("Choose sites to track").send_keys(Keys.ENTER)
    driver.switch_to.window(wait.until(lambda d:next(iter(set(d.window_handles)-open_before),False)))
    wait.until(lambda d:d.current_url==extension+"/options.html#sites")
    wait.until(lambda d:"No sites tracked yet." in d.find_element(By.TAG_NAME,"body").text)
    assert permissions()==empty
    viewport(360,760)
    narrow=layout()
    assert narrow["width"]==360 and narrow["height"]==760 and narrow["spread"]<=360, narrow
    assert narrow["scrollY"]==0 and 0<=narrow["top"]<narrow["bottom"]<=760 and narrow["advancedAfter"],narrow
    screenshot("installed-firefox-sites-360x760")

    viewport(320,640)
    compact=layout()
    assert compact["spread"]<=320 and compact["height"]==640,compact
    button("Find a supported site").send_keys(Keys.ENTER)
    await_focus(FINDER)
    jump=layout()
    assert 0<=jump["top"]<jump["bottom"]<=640 and jump["spread"]<=320 and permissions()==empty,jump

    # Scope disclosure remains in the actual keyboard path; merely entering a URL grants nothing.
    address=driver.find_element(By.ID,"custom-site-address")
    address.send_keys("https://fixture-site.invalid:9443/path")
    disclosure=wait.until(lambda d:d.find_element(By.ID,"custom-site-preview"))
    assert "https://fixture-site.invalid/*" in disclosure.text
    assert "custom-site-scope" in address.get_dom_attribute("aria-describedby").split()
    assert "every page and port" in driver.find_element(By.ID,"custom-site-scope").text
    assert permissions()==empty
    address.send_keys(Keys.CONTROL,"a")
    address.send_keys(Keys.BACKSPACE)
    button("Find a supported site").send_keys(Keys.ENTER)
    await_focus(FINDER)
    driver.find_element(By.CSS_SELECTOR,FINDER).send_keys("YouTube")
    checked=wait.until(lambda d:d.find_element(By.XPATH,
      "//label[input[@type='checkbox'] and span[normalize-space()='YouTube']]/input"))
    assert not checked.is_selected() and permissions()==empty

    # Use real keyboard navigation to the actual checkbox; no script-based click or pregrant.
    for _ in range(32):
        if driver.switch_to.active_element==checked:
            break
        ActionChains(driver).send_keys(Keys.TAB).perform()
    assert driver.switch_to.active_element==checked
    ActionChains(driver).send_keys(Keys.SPACE).perform()
    consent(False)
    wait.until(lambda d:"Permission was not granted." in d.find_element(By.TAG_NAME,"body").text)
    assert not checked.is_selected()
    # The focused native checkbox remains the same control after a denial.
    wait.until(lambda d:d.switch_to.active_element==checked, "Native Deny must return keyboard focus to the chosen site")
    ActionChains(driver).send_keys(Keys.SPACE).perform()
    consent(True)
    wait.until(lambda _:checked.is_selected())
    button("Manage tracked sites (1)").send_keys(Keys.ENTER)
    revoke=wait.until(lambda d:d.find_element(By.XPATH,
        "//button[@aria-label="+json.dumps("Revoke "+SITE)+"]"))
    revoke.send_keys(Keys.ENTER)
    wait.until(lambda _:permissions()==empty)
    wait.until(lambda _:not checked.is_selected())

    # Visit History through the real onboarding link after returning to an untracked state.
    link=wait.until(lambda d:d.find_element(By.XPATH,
        "//div[contains(@class,'empty')]//ol//a[normalize-space()='History']"))
    link.send_keys(Keys.ENTER)
    wait.until(lambda d:d.current_url==extension+"/options.html#history")
    wait.until(lambda d:"No scrobbles yet." in d.find_element(By.TAG_NAME,"body").text)
    # The runner also opens a separate, identical History URL to verify served ZIP
    # members. Read this current tab's ledger, not a BiDi URL lookup across both tabs.
    counts=driver.execute_async_script("""
      const done=arguments[arguments.length-1],open=indexedDB.open('omniscrobbler-ledger');
      open.onerror=()=>done(null);
      open.onsuccess=()=>{
        const db=open.result,tx=db.transaction(['events','queue','receipts']);
        const counters=['events','queue','receipts'].map(name=>tx.objectStore(name).count());
        tx.oncomplete=()=>{db.close();done(counters.map(row=>row.result));};
        tx.onabort=()=>{db.close();done(null);};
      };
    """)
    assert counts==[0,0,0] and not HOSTS
    print(f"PASS installed Firefox {driver.capabilities['browserVersion']} sites-first-use-reflow: "
          f"finder {narrow['top']:.1f}–{narrow['bottom']:.1f}px within first 360x760 viewport, 320px "
          "reflow and keyboard finder, real YouTube Deny→Allow→revoke, then empty local History")
    return {"nativePopupToSites":True,"firstViewport360":True,"catalogFinderTopCss":narrow["top"],
            "catalogFinderBottomCss":narrow["bottom"],"advancedFollowsCatalog":True,
            "reflow320WithoutHorizontalScroll":True,"nativeKeyboardFinderFocused":True,
            "customScopeDisclosurePreserved":True,"noGrantBeforeChoice":True,
            "nativeSingleSiteDeny":True,"focusReturnedAfterDeny":True,"nativeSingleSiteAllow":True,"nativeSingleSiteRevoke":True,
            "onboardingLinkOpensEmptyHistory":True,"ordinaryHistoryRows":0,
            "closedProxyConnects":0,"providerForwarding":0}
