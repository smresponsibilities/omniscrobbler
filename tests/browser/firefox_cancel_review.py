"""Test the actual installed popup's queued Cancel against concurrent native IDB writes."""
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys

from firefox_bidi import MainRealm
from firefox_lookup_policy import HOSTS, RELEASE_FIRST
from firefox_popup_ledger_ready import open_review_history

FIRST = "Synthetic queued cancellation"
SECOND = "Synthetic rescheduled delivery"
SIBLING = "Synthetic independent delivery"


def run(driver, wait, navigate):
    RELEASE_FIRST.set()
    route = "/options.html?fixture=cancel-review#history"
    peer, readiness = open_review_history(driver, wait, navigate, route)
    fixture = [["stale-row", FIRST], ["stale-job", SECOND], ["sibling", SIBLING]]
    assert driver.execute_async_script("""
      const done=arguments[arguments.length-1],fixtures=arguments[0],open=indexedDB.open('omniscrobbler-ledger');
      open.onerror=()=>done(false);open.onsuccess=()=>{
        const db=open.result,tx=db.transaction(['events','queue','meta'],'readwrite'),now=Date.now();
        const marker=tx.objectStore('meta').get('migrationVersion');
        marker.onsuccess=()=>{
          if(marker.result?.value!==1){tx.abort();return;}
          fixtures.forEach(([id,title],i)=>{
            const deadline=now+86400000+1000*i;
            tx.objectStore('events').add({id,createdAt:now+i,status:'queued',attempts:0,delivered:{},
              resolved:{kind:'show',ids:{trakt:510+i},confidence:1,source:'user',title},
              destinationIds:['trakt'],undoUntil:deadline,nextAttemptAt:deadline,resolutionPending:false,
              state:{kind:'show',connectorId:'generic-video',rawTitle:title,
                url:'https://cancel-fixture.invalid/'+id,season:1,episode:4,capturedAt:now+i,
                progress:1,paused:false}});
            tx.objectStore('queue').add({eventId:id,backendId:'trakt',
              accountId:'synthetic-original-'+i,status:'pending',nextAttemptAt:deadline,attempts:0});
          });
        };
        tx.onabort=()=>{db.close();done(false);};tx.oncomplete=()=>{db.close();done(true);};
      };
    """, fixture) is True

    def data():
        return driver.execute_async_script("""
          const done=arguments[arguments.length-1],open=indexedDB.open('omniscrobbler-ledger');
          open.onerror=()=>done(null);open.onsuccess=()=>{
            const db=open.result,tx=db.transaction(['events','queue','receipts','sessions']),
              rows=tx.objectStore('events').getAll(), jobs=tx.objectStore('queue').getAll(),
              receipts=tx.objectStore('receipts').getAll(), sessions=tx.objectStore('sessions').getAll();
            tx.onabort=()=>{db.close();done(null);};
            tx.oncomplete=()=>{db.close();done({
              rows:Object.fromEntries(rows.result.map(row=>[row.id,row])),
              jobs:Object.fromEntries(jobs.result.map(row=>[row.eventId,row])),
              receipts:receipts.result,sessions:sessions.result});};
          };
        """)

    before = data()
    assert set(before["rows"]) == set(before["jobs"]) == {row[0] for row in fixture}
    assert not before["receipts"] and not before["sessions"]
    navigate("/popup.html")
    popup = driver.current_window_handle

    def action(title):
        return wait.until(lambda d: next((element for element in d.find_elements(
            By.CSS_SELECTOR, f"button[aria-label='Cancel scrobble for {title}']")
            if element.is_enabled() and element.is_displayed()),False))

    def notice(fragment):
        wait.until(lambda d: any(fragment in node.text
            for node in d.find_elements(By.CSS_SELECTOR,"[role=alert]")))

    def held_write_and_cancel(row_id, change_number, action_title):
        import json
        driver.switch_to.window(peer)
        other=MainRealm(driver,route)
        driver.switch_to.window(popup)
        shown=MainRealm(driver,"/popup.html")
        try:
            assert shown.evaluate("""(()=>{
              window.cancelFixtureQueued=false;
              if(!window.cancelFixtureOriginal)
                window.cancelFixtureOriginal=IDBDatabase.prototype.transaction;
              IDBDatabase.prototype.transaction=function(stores,mode,...rest){
                if(mode==='readwrite' && Array.isArray(stores) &&
                   ['events','queue','receipts','meta'].every(name=>stores.includes(name)))
                  window.cancelFixtureQueued=true;
                return window.cancelFixtureOriginal.call(this,stores,mode,...rest);
              };
              return true;
            })()""") is True
            assert other.evaluate(f"""new Promise((done,fail)=>{{
              const [id,renumber]={json.dumps([row_id,change_number])};
              const open=indexedDB.open('omniscrobbler-ledger');open.onerror=()=>fail(open.error);
              open.onsuccess=()=>{{
                const db=open.result,tx=db.transaction(['events','queue'],'readwrite'),
                  rows=tx.objectStore('events'), queue=tx.objectStore('queue');
                const current=rows.get(id);
                window.cancelFixture={{release:false,committed:false}};
                tx.oncomplete=()=>{{db.close();window.cancelFixture.committed=true;}};
                tx.onabort=()=>{{db.close();fail(tx.error);}};
                current.onsuccess=()=>{{
                  const row=current.result, old=queue.get([id,'trakt']);
                  old.onsuccess=()=>{{
                    if(renumber) rows.put({{...row,corrected:true,state:{{...row.state,episode:6}}}});
                    queue.put({{...old.result,nextAttemptAt:old.result.nextAttemptAt+60000}});
                    function keep(){{
                      const retained=rows.get(id);
                      retained.onsuccess=()=>{{if(!window.cancelFixture.release)keep();}};
                    }}
                    keep();done(true);
                  }};
                }};
              }};
            }})""") is True
            action(action_title).send_keys(Keys.ENTER)
            wait.until(lambda _:shown.evaluate("window.cancelFixtureQueued"))
            assert other.evaluate("!window.cancelFixture.committed") is True
            other.evaluate("window.cancelFixture.release=true")
            wait.until(lambda _:other.evaluate("window.cancelFixture.committed"))
        finally:
            other.evaluate("window.cancelFixture && (window.cancelFixture.release=true)")
            shown.close()
            other.close()

    held_write_and_cancel("stale-row", True, FIRST)
    notice("Nothing was cancelled")
    first = data()
    assert first["rows"]["stale-row"] == {**before["rows"]["stale-row"], "corrected":True,
        "state":{**before["rows"]["stale-row"]["state"],"episode":6}}
    assert first["jobs"]["stale-row"] == {**before["jobs"]["stale-row"],
        "nextAttemptAt":before["jobs"]["stale-row"]["nextAttemptAt"]+60000}
    assert first["rows"]["sibling"] == before["rows"]["sibling"]
    assert first["jobs"]["sibling"] == before["jobs"]["sibling"]
    assert not HOSTS and not first["receipts"]

    held_write_and_cancel("stale-job", False, SECOND)
    notice("Nothing was cancelled")
    second = data()
    assert second["rows"] == first["rows"]
    assert second["jobs"] == {**first["jobs"], "stale-job": {**first["jobs"]["stale-job"],
        "nextAttemptAt":first["jobs"]["stale-job"]["nextAttemptAt"]+60000}}
    assert not HOSTS and not second["receipts"]

    # Changing a different row must not invalidate this freshly reviewed Cancel.
    held_write_and_cancel("sibling", False, FIRST)
    notice("Capture cancelled.")
    finished = data()
    assert finished["rows"]["stale-row"]["lastError"] == "Cancelled by user"
    assert finished["rows"]["stale-row"]["state"]["episode"] == 6
    assert finished["rows"]["stale-row"]["resolved"] == first["rows"]["stale-row"]["resolved"]
    assert finished["rows"]["stale-job"] == second["rows"]["stale-job"]
    assert finished["jobs"] == {"stale-job":second["jobs"]["stale-job"],"sibling":{
        **second["jobs"]["sibling"],"nextAttemptAt":second["jobs"]["sibling"]["nextAttemptAt"]+60000}}
    assert not HOSTS and not finished["receipts"]

    # Fresh native approvals clean up the remaining future-dated synthetic work.
    action(SECOND).send_keys(Keys.ENTER)
    wait.until(lambda _: "stale-job" not in data()["jobs"])
    action(SIBLING).send_keys(Keys.ENTER)
    wait.until(lambda _: not data()["jobs"])
    final = data()
    assert set(final["rows"]) == set(before["rows"])
    assert all(row["lastError"] == "Cancelled by user" for row in final["rows"].values())
    assert not final["sessions"] and not final["receipts"] and not HOSTS
    print(f"PASS installed Firefox {driver.capabilities['browserVersion']} cancel-review: "
          "trusted keyboard Cancel preserved newer episode and rescheduled delivery; queue-only drift "
          "also refused; fresh exact action cancelled only its row despite unrelated changes, zero sends")
    return {**readiness,"nativeCrossContext":True,"newerEpisodePreserved":True,"rescheduledJobAndAccountPreserved":True,
            "queueOnlyDriftRejected":True,"freshCancellation":True,"unrelatedMutationAllowed":True,
            "historyAndIdentityPreserved":True,"syntheticJobsCleanedUp":True,"closedProxyConnects":0,
            "providerForwarding":0}
