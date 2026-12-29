"""Installed Now playing controls on silent local Plex playback; never forward provider traffic."""
import os

from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.support.ui import Select

import firefox_completion_policy as fixture
from firefox_lookup_policy import FIRST, SECOND, HOSTS, RELEASE_FIRST, closed_proxy_accounts


def run(driver, wait, navigate, decide_native_host_prompt, addon):
    return fixture.run(driver, wait, navigate, decide_native_host_prompt, addon, scenario=journey)


def journey(driver, wait, navigate, decide_native_host_prompt, addon):
    navigate('/options.html#history')
    closed_proxy_accounts(driver, addon)
    assert driver.execute_async_script("""
       const done=arguments[arguments.length-1];
       browser.storage.local.get('settings').then(({settings})=>browser.storage.local.set({
         settings:{...settings,thresholds:{minDurationSeconds:5,videoThreshold:0.95}}}))
           .then(()=>done(true),()=>done(false));
    """) is True
    decide_native_host_prompt(fixture.SCOPE, allow=True)
    navigate('/options.html#accounts')
    toggle = wait.until(lambda d: next((e for e in d.find_elements(By.XPATH,
        "//li[.//span[normalize-space()='Trakt']]//label[contains(.,'Publish now playing')]/input")
        if e.is_enabled()), False))
    assert not toggle.is_selected()
    toggle.send_keys(Keys.SPACE)
    wait.until(lambda d: d.execute_async_script("""
       const done=arguments[arguments.length-1];
       browser.storage.local.get('settings').then(({settings})=>done(
         settings?.nowPlaying?.trakt===true && settings?.nowPlaying?.simkl!==true));
    """))

    navigate('/options.html#sites')
    sites = driver.current_window_handle
    panel = fixture.PANEL
    wait.until(lambda d: d.find_element(By.XPATH, panel + '/summary')).send_keys(Keys.ENTER)
    driver.find_element(By.XPATH, panel + "//input[@type='url']").send_keys(fixture.ORIGIN)
    Select(driver.find_element(By.XPATH, panel + '//select')).select_by_value('local')
    wait.until(lambda d: next((e for e in d.find_elements(By.XPATH,
        panel + "//button[normalize-space()='Save site policy']") if e.is_enabled()), False)).send_keys(Keys.ENTER)
    wait.until(lambda d: d.execute_async_script("""
       const done=arguments[arguments.length-1], origin=arguments[0];
       browser.storage.local.get('site-policy:v1').then(v=>done(
         v['site-policy:v1']?.some(r=>r.origin===origin && r.destinations?.length===0)));
    """, fixture.ORIGIN))

    def play(path):
        driver.switch_to.new_window('tab')
        player=driver.current_window_handle
        driver.get(fixture.ORIGIN+path)
        wait.until(lambda d: d.find_element(By.ID,'play')).send_keys(Keys.ENTER)
        wait.until(lambda d: d.execute_script("""
            const v=document.querySelector('video');
            return document.hasFocus()&&v.currentTime>=3&&v.currentTime<12&&v.readyState>=3;
        """))
        return player

    def rows():
        return driver.execute_async_script("""
            const done=arguments[arguments.length-1],open=indexedDB.open('omniscrobbler-ledger');
            open.onerror=()=>done(null);
            open.onsuccess=()=>{
              const db=open.result,tx=db.transaction(['events','queue','receipts']);
              const events=tx.objectStore('events').getAll(),queue=tx.objectStore('queue').count(),
                receipts=tx.objectStore('receipts').count();
              tx.oncomplete=()=>{db.close();done({events:events.result,queue:queue.result,receipts:receipts.result});};
              tx.onabort=()=>{db.close();done(null);};
            };
        """)

    RELEASE_FIRST.set()
    play('/first')
    if os.environ.get('EXPECT_OLD_NOW_PLAYING_POLICY') == '1':
        wait.until(lambda _: FIRST in HOSTS and SECOND in HOSTS)
    else:
        assert not HOSTS, HOSTS
    driver.close()
    driver.switch_to.window(sites)
    before = rows()
    assert before and len(before['events'])==1 and before['queue']==before['receipts']==0, before
    local = before['events'][0]
    assert local['startedOnly'] is True and local['state']['connectorId']=='plex', local
    assert not local.get('resolved') and not local.get('resolutionPending'), local
    if os.environ.get('EXPECT_OLD_NOW_PLAYING_POLICY') == '1':
        print(f"RED exact Firefox {driver.capabilities['browserVersion']}: Local only leaked to both catalog CONNECTs")
        return None

    button = wait.until(lambda d: d.find_element(By.XPATH, panel + "//button[normalize-space()='Remove policy']"))
    button.send_keys(Keys.ENTER)
    wait.until(lambda d: 'Site now inherits global settings.' in d.find_element(By.XPATH, panel).text)
    play('/control')
    wait.until(lambda d: HOSTS.count(FIRST)==1, "Fresh permitted Started must ask its opt-in catalog")
    assert SECOND not in HOSTS, HOSTS
    driver.close()
    driver.switch_to.window(sites)
    final = rows()
    assert final and final['queue']==final['receipts']==0 and len(final['events'])==2, final
    by_id={item['id']:item for item in final['events']}
    assert by_id[local['id']]==local
    control=next(item for item in by_id.values() if item['id']!=local['id'])
    assert control['startedOnly'] is True and control['state']['url'].endswith('/control'), control
    assert driver.execute_async_script("""
       const done=arguments[arguments.length-1];
       browser.storage.local.get('now-playing').then(r=>done(!r['now-playing'] ||
           !Object.keys(r['now-playing']).length));
    """) is True
    navigate('/options.html#history')
    wait.until(lambda d: all(t in d.find_element(By.TAG_NAME,'body').text for t in (fixture.TITLE, fixture.CONTROL)))
    print(f"PASS exact Firefox {driver.capabilities['browserVersion']}: Now playing respected Local only, "
          "and new allowed playback contacted only the opted-in catalog through a closed proxy")
    return {
      'nativeTrackingAllow': True, 'nativeTraktOptInControl': True, 'localStartedPreserved': True,
      'localPayloadLookupAttempts': 0, 'authorizedTraktLookupAttempts': HOSTS.count(FIRST),
      'nonOptedSimklLookupAttempts': HOSTS.count(SECOND), 'providerForwarding': 0,
      'noNowPlayingReceipts': True, 'localAndControlHistory': True,
    }
