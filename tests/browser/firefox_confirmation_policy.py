"""Prove the packaged popup's final routing boundary; loopback proxy never forwards."""
import json
import os

from selenium.common.exceptions import TimeoutException
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.support.ui import Select

from firefox_bidi import MainRealm
from firefox_completion_policy import PANEL
from firefox_lookup_policy import HOSTS, RELEASE_FIRST, closed_proxy_accounts

ORIGIN = "https://confirm-policy.invalid"
FIRST = "Juniper Policy Fixture"
CONTROL = "Copper Control Fixture"
FAILED = "Aster Failed Receipt Fixture"


def run(driver, wait, navigate, addon):
    RELEASE_FIRST.set()
    navigate("/options.html#history")
    closed_proxy_accounts(driver, addon)
    assert driver.execute_async_script("""
        const done=arguments[arguments.length-1], [first,control,failed,origin]=arguments[0];
        (async()=>{
          const now=Date.now();
          const {settings}=await browser.storage.local.get('settings');
          await browser.storage.local.set({settings:{...settings,undoWindowSeconds:86400}});
          const media=(title,trakt)=>({kind:'movie',title,ids:{trakt},source:'search',confidence:1});
          const occurrence=(id,title,t)=>({id,createdAt:t,state:{connectorId:'generic-video',kind:'movie',
            rawTitle:title,url:origin+'/'+id,capturedAt:t,paused:false,progress:1}, status:'needs-confirmation',
            lastError:'ambiguous-id',delivered:{},attempts:0,resolutionPending:false});
          return new Promise((ok,no)=>{
            const open=indexedDB.open('omniscrobbler-ledger');open.onerror=()=>no(open.error);
            open.onsuccess=()=>{
              const db=open.result, tx=db.transaction(['meta','events','receipts'],'readwrite');
              const meta=tx.objectStore('meta'), events=tx.objectStore('events'), receipts=tx.objectStore('receipts');
              const marker=meta.get('migrationVersion');
              marker.onsuccess=()=>{
                if(marker.result?.value!==1){tx.abort();return;}
                meta.put({key:'cs-105:graph', pins:[], entries:[{title:first,trakt:7301},{title:control,trakt:7302}]
                  .map(({title,trakt})=>({candidate:{key:'policy-fixture-'+trakt,media:media(title,trakt)},
                     cachedAt:now,touchedAt:now}))});
                events.add(occurrence('w104-first',first,now));
                events.add(occurrence('w104-control',control,now+1));
                events.add({...occurrence('w104-failed',failed,now+2),status:'failed',attempts:1,
                  resolved:media(failed,7303),destinationIds:['trakt'],delivered:{trakt:'failed'},
                  undoUntil:now+86400000,lastError:'Fixture failure'});
                receipts.add({eventId:'w104-failed',backendId:'trakt',accountId:'test-first',
                   outcome:'failed',outcomeAt:now,attempts:1,retrySource:'ordinary',lastError:'Fixture failure'});
              };
              tx.onabort=()=>{db.close();no(tx.error);};
              tx.oncomplete=()=>{db.close();ok(true);};
            };
          });
        })().then(done,()=>done(false));
    """, [FIRST, CONTROL, FAILED, ORIGIN]) is True

    navigate("/options.html#history")
    history = driver.current_window_handle
    wait.until(lambda d: d.find_element(By.CSS_SELECTOR, f"button[aria-label='Review delivery retries for {FAILED}']")).send_keys(Keys.ENTER)
    retry_xpath = "//button[normalize-space()='Queue retry for Trakt']"
    retry = wait.until(lambda d: d.find_element(By.XPATH, retry_xpath))
    navigate("/options.html#sites")
    sites = driver.current_window_handle
    wait.until(lambda d: d.find_element(By.XPATH, PANEL + "/summary")).send_keys(Keys.ENTER)
    driver.find_element(By.XPATH, PANEL + "//input[@type='url']").send_keys(ORIGIN)
    Select(driver.find_element(By.XPATH, PANEL + "//select")).select_by_value("local")
    wait.until(lambda d: d.find_element(By.XPATH, PANEL + "//button[normalize-space()='Save site policy']").is_enabled())

    def snapshot():
        return driver.execute_async_script("""
            const done=arguments[arguments.length-1],open=indexedDB.open('omniscrobbler-ledger');
            open.onerror=()=>done(null);
            open.onsuccess=()=>{
              const db=open.result,tx=db.transaction(['events','queue','receipts']);
              const events=tx.objectStore('events').getAll(),queue=tx.objectStore('queue').getAll(),
                receipts=tx.objectStore('receipts').getAll();
              tx.oncomplete=()=>{db.close();done({
                events:Object.fromEntries(events.result.map(x=>[x.id,x])),
                queue:queue.result,receipts:receipts.result});};
              tx.onabort=()=>{db.close();done(null);};
            };
        """)

    before = snapshot()
    assert before and not before["queue"] and len(before["receipts"])==1, before

    def choose(title):
        article = f"//article[p[normalize-space()={json.dumps(title)}]]"
        wait.until(lambda d: d.find_element(By.XPATH, article + "//button[span[normalize-space()="+json.dumps(title)+"]]")).send_keys(Keys.ENTER)
        return wait.until(lambda d: d.find_element(By.XPATH, article + "//button[normalize-space()='Confirm and continue']"))

    navigate("/popup.html")
    popup=driver.current_window_handle
    choose(FIRST)
    realm=MainRealm(driver, "/popup.html")
    try:
        assert realm.evaluate("""(()=>{
          const local=browser.storage.local, original=local.get.bind(local);
          window.confirmFixture={reached:false,released:false};
          const fenced=async function(keys){
            if(keys==='backends:trakt'&&!window.confirmFixture.reached){
              window.confirmFixture.reached=true;
              await new Promise(resolve=>window.confirmFixture.release=()=>{
                window.confirmFixture.released=true;resolve();
              });
            }
            return original(keys);
          };
          local.get=fenced;
          const put=IDBObjectStore.prototype.put;
          IDBObjectStore.prototype.put=function(value,...keys){
            try{return put.call(this,value,...keys);}
            catch(error){
              if(this.name==='events'&&value?.id==='w104-first'&&value?.resolved)
                window.confirmFixture.writeError=error.name;
              throw error;
            }
          };
          return browser.storage.local.get===fenced;
        })()""") is True
        wait.until(lambda d: d.find_element(By.XPATH, "//button[normalize-space()='Confirm and continue']")).send_keys(Keys.ENTER)
        wait.until(lambda _: realm.evaluate("window.confirmFixture.reached&&!window.confirmFixture.released"),
                   "Popup must reach the real adapter connection check before Sites can change routing")
        driver.switch_to.window(sites)
        wait.until(lambda d: d.find_element(By.XPATH, PANEL + "//button[normalize-space()='Save site policy']")).send_keys(Keys.ENTER)
        wait.until(lambda d: d.execute_async_script("""
          const done=arguments[arguments.length-1],origin=arguments[0];
          browser.storage.local.get('site-policy:v1').then(r=>done(
            r['site-policy:v1']?.some(p=>p.origin===origin && p.destinations?.length===0)));
        """, ORIGIN))
        assert snapshot()==before, "Popup committed before the Sites edit"
        assert realm.evaluate("window.confirmFixture.reached&&!window.confirmFixture.released") is True
        assert realm.evaluate("window.confirmFixture.release();window.confirmFixture.released") is True
        try:
            if os.environ.get('EXPECT_OLD_CONFIRMATION_POLICY') == '1':
                wait.until(lambda _: realm.evaluate("window.confirmFixture.writeError||''"))
                assert realm.evaluate("window.confirmFixture.writeError")=='DataCloneError'
                assert snapshot()==before and not HOSTS
                driver.switch_to.window(popup)
                wait.until(lambda d: 'Unable to save confirmation' in d.find_element(By.TAG_NAME,"body").text)
                print(f"RED exact Firefox {driver.capabilities['browserVersion']}: the real popup failed "
                      "with DataCloneError before it could commit the stale route")
                return None
            settled=wait.until(lambda _: next((got for got in [snapshot()]
                 if got and got['events']['w104-first']['status']!='needs-confirmation'),False))
        except TimeoutException:
            diagnostic=snapshot()
            driver.switch_to.window(popup)
            text=driver.find_element(By.TAG_NAME, 'body').text
            raise AssertionError(('Popup did not settle', diagnostic, text)) from None
    finally:
        realm.close()

    retained=settled['events']['w104-first']
    assert retained['state']==before['events']['w104-first']['state']
    assert settled['receipts']==before['receipts'] and not HOSTS
    assert retained['status']=='pending' and retained['destinationIds']==[], retained
    assert retained['resolved']['ids']=={'trakt':7301} and retained['resolved']['source']=='user'
    assert not settled['queue']
    wait.until(lambda d: d.execute_async_script("""
        const done=arguments[arguments.length-1];
        browser.storage.local.get().then(r=>done(Object.entries(r).some(([k,v])=>
          k.startsWith('alias:')&&v?.ids?.trakt===7301&&v?.source==='user')));
    """))
    driver.switch_to.window(history)
    retry.send_keys(Keys.ENTER)
    wait.until(lambda d: "Nothing was queued" in d.find_element(By.TAG_NAME,"body").text)
    assert snapshot()==settled, "Retry erased the failed receipt or queued despite Local only"

    driver.switch_to.window(sites)
    wait.until(lambda d: d.find_element(By.XPATH, PANEL + "//button[normalize-space()='Remove policy']")).send_keys(Keys.ENTER)
    wait.until(lambda d: "Site now inherits global settings." in d.find_element(By.XPATH,PANEL).text)
    driver.switch_to.window(history)
    opener=wait.until(lambda d: d.find_element(By.CSS_SELECTOR,f"button[aria-label='Review delivery retries for {FAILED}']"))
    opener.send_keys(Keys.ENTER)
    opener.send_keys(Keys.ENTER)
    wait.until(lambda d: d.find_element(By.XPATH,retry_xpath)).send_keys(Keys.ENTER)
    wait.until(lambda d: "Retry queued for Trakt" in d.find_element(By.TAG_NAME,"body").text)
    driver.switch_to.window(popup)
    choose(CONTROL).send_keys(Keys.ENTER)
    driver.switch_to.window(sites)
    after=wait.until(lambda _: next((got for got in [snapshot()] if got and len(got['queue'])==2),False))
    assert after['events']['w104-first']==retained and not after['receipts']
    assert after['events']['w104-control']['status']=='queued'
    assert all(job['backendId']=='trakt' and job['accountId']=='test-first' and job['attempts']==0
               and job['nextAttemptAt']>after['events']['w104-control']['createdAt']+1000
               for job in after['queue'])
    assert {job['eventId'] for job in after['queue']}=={'w104-control','w104-failed'} and not HOSTS
    assert driver.execute_async_script("""
      const done=arguments[arguments.length-1], open=indexedDB.open('omniscrobbler-ledger');
      open.onerror=()=>done(false);
      open.onsuccess=()=>{
        const db=open.result, tx=db.transaction('queue','readwrite');
        for(const id of ['w104-control','w104-failed']) tx.objectStore('queue').delete([id,'trakt']);
        tx.oncomplete=()=>{db.close();done(true);};tx.onabort=()=>{db.close();done(false);};
      };
    """) is True
    assert not snapshot()['queue']
    print(f"PASS exact Firefox {driver.capabilities['browserVersion']}: local policy won popup and retry races; "
          "History and local match preserved; fresh review could queue only the allowed synthetic account, no transports")
    return {"realPopupConfirmation":True,"connectionReadHeld":True,"localOnlySavedBeforeRelease":True,
            "capturedHistoryAndMappingRetained":True,"blockedRetryPreservedReceipt":True,
            "freshConfirmationAndRetryControls":True,"onlyOriginalSyntheticDestination":True,
            "cleanupRemovedSyntheticJobs":True,"closedProxyConnects":0,"providerForwarding":0}
