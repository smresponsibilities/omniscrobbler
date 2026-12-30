"""Exact installed popup decisions against native, cross-context IndexedDB writes."""
import json

from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys

from firefox_bidi import MainRealm
from firefox_lookup_policy import HOSTS, RELEASE_FIRST
from firefox_popup_ledger_ready import open_review_history

DISCARD = "Synthetic stale discard"
UNIT = "Synthetic stale unit"
RELEASE = "Synthetic stale MangaDex release"
DISCARD_BUTTON = "Not media; never ask again"


def run(driver, wait, navigate):
    RELEASE_FIRST.set()
    peer, readiness = open_review_history(
        driver, wait, navigate, "/options.html?fixture=confirmation-review#history"
    )
    rows = [
        ["discard-review", DISCARD, "anime", "generic-video"],
        ["unit-review", UNIT, "anime", "generic-video"],
        ["release-review", RELEASE, "manga", "mangadex"],
    ]
    assert driver.execute_async_script("""
      const done=arguments[arguments.length-1],open=indexedDB.open('omniscrobbler-ledger');
      const rows=arguments[0];
      open.onerror=()=>done(false);open.onsuccess=()=>{
        const db=open.result,tx=db.transaction(['events','meta'],'readwrite'), now=Date.now();
        const marker=tx.objectStore('meta').get('migrationVersion');
        marker.onsuccess=()=>{
          if(marker.result?.value!==1){tx.abort();return;}
          for(const [id,title,kind,connectorId] of rows) {
            const manga=kind==='manga';
            tx.objectStore('events').add({id,createdAt:now,status:'needs-confirmation',
              attempts:0,delivered:{},resolutionPending:false,
              ...(manga?{releaseReview:'unreviewed'}:{lastError:'ambiguous-id'}),
              state:{kind,connectorId,rawTitle:title,capturedAt:now,progress:1,paused:false,
                ...(manga?{url:'https://mangadex.org/chapter/3fa85f64-5717-4562-b3fc-2c963f66afa6',
                          mangaSeriesId:'7f9915f2-3c98-4eb6-ac6f-f0bb489c8cb7',chapter:4}
                         :{url:'https://review-fixture.invalid/'+id,season:1,episode:4})}});
          }
        };
        tx.onabort=()=>{db.close();done(false);};tx.oncomplete=()=>{db.close();done(true);};
      };
    """, rows) is True

    def state():
        return driver.execute_async_script("""
          const done=arguments[arguments.length-1], open=indexedDB.open('omniscrobbler-ledger');
          open.onerror=()=>done(null);
          open.onsuccess=()=>{
            const db=open.result, tx=db.transaction(['events','sessions','queue','receipts']),
              events=tx.objectStore('events').getAll(), sessions=tx.objectStore('sessions').getAll(),
              queue=tx.objectStore('queue').getAll(), receipts=tx.objectStore('receipts').getAll();
            tx.onabort=()=>{db.close();done(null);};
            tx.oncomplete=()=>{
              db.close();
              browser.storage.local.get().then(r=>done({
                events:Object.fromEntries(events.result.map(row=>[row.id,row])),
                sessions:sessions.result, queue:queue.result, receipts:receipts.result,
                decisions:Object.entries(r).filter(([k])=>k.startsWith('not-media:'))
              }));
            };
          };
        """)

    before = state()
    assert set(before["events"]) == {row[0] for row in rows}
    assert not before["queue"] and not before["receipts"] and not before["decisions"]
    navigate("/popup.html")
    popup = driver.current_window_handle

    def article(title):
        return f"//article[p[normalize-space()={json.dumps(title)}]]"

    def button(title, label):
        return wait.until(lambda d: d.find_element(By.XPATH, article(title)
                           + f"//button[normalize-space()={json.dumps(label, ensure_ascii=False)}]"))

    def ready_button(title, label):
        return wait.until(
            lambda _: (element if (element := button(title, label)).is_enabled()
                       and element.is_displayed() else False),
            f"Expected enabled, visible native control: {label}",
        )

    def press(title, label):
        ready_button(title, label).send_keys(Keys.ENTER)

    def conflict(text):
        wait.until(lambda d: any(text in e.text for e in d.find_elements(By.CSS_SELECTOR, "[role=alert]")))

    def hold_writer(event_id, title):
        driver.switch_to.window(peer)
        other = MainRealm(driver, "/options.html?fixture=confirmation-review#history")
        driver.switch_to.window(popup)
        first = MainRealm(driver, "/popup.html")
        try:
            assert other.evaluate(f"""new Promise((done,fail)=>{{
              const open=indexedDB.open('omniscrobbler-ledger');open.onerror=()=>fail(open.error);
              open.onsuccess=()=>{{
                const db=open.result,tx=db.transaction('events','readwrite'), rows=tx.objectStore('events');
                const read=rows.get({json.dumps(event_id)});
                window.reviewFixture={{release:false,committed:false}};
                tx.oncomplete=()=>{{db.close();window.reviewFixture.committed=true;}};
                tx.onabort=()=>{{db.close();fail(tx.error);}};
                read.onsuccess=()=>{{
                  const row=read.result, field=row.state.kind==='manga'?'chapter':'episode';
                  rows.put({{...row,corrected:true,reviewTitle:{json.dumps(title)},
                            state:{{...row.state,[field]:6}}}});
                  function keep(){{
                    const pending=rows.get(row.id);
                    pending.onsuccess=()=>{{if(!window.reviewFixture.release)keep();}};
                  }}
                  keep();done(true);
                }};
              }};
            }})""") is True
            assert first.evaluate("""(()=>{
              window.reviewFixtureQueued=false;
              if(!window.reviewFixtureOriginal)
                window.reviewFixtureOriginal=IDBDatabase.prototype.transaction;
              IDBDatabase.prototype.transaction=function(stores,mode,...rest){
                // Ledger first reads the review; a stale occurrence must never reach a write.
                if(['readonly','readwrite'].includes(mode) && Array.isArray(stores) && ['events','queue','receipts','meta']
                   .every(name=>stores.includes(name))) window.reviewFixtureQueued=true;
                return window.reviewFixtureOriginal.call(this,stores,mode,...rest);
              };
              return true;
            })()""") is True
            driver.switch_to.window(popup)
            return other, first
        except BaseException:
            other.evaluate("window.reviewFixture && (window.reviewFixture.release=true)")
            other.close()
            first.close()
            raise

    def overlap(event_id, title, updated, label):
        # A committed preceding edit does not mean the popup finished refreshing.
        # Holding an events writer while waiting for that refresh stalls the UI
        # before the action under test. Require the real control to settle first.
        assert label == ready_button(title, label).text
        writer, popup_realm = hold_writer(event_id, updated)
        try:
            assert popup_realm.evaluate("window.reviewFixtureQueued") is False
            assert writer.evaluate("!window.reviewFixture.committed") is True
            press(title, label)
            wait.until(lambda _: popup_realm.evaluate("window.reviewFixtureQueued"))
            assert writer.evaluate("!window.reviewFixture.committed") is True
            writer.evaluate("window.reviewFixture.release=true")
            wait.until(lambda _: writer.evaluate("window.reviewFixture.committed"))
        finally:
            writer.evaluate("window.reviewFixture.release=true")
            popup_realm.close()
            writer.close()

    # The still-visible older button may not delete the row or install a broad exclusion.
    overlap("discard-review", DISCARD, "A newer reviewed capture", DISCARD_BUTTON)
    conflict("This capture changed or can no longer be discarded")
    wait.until(lambda d: "A newer reviewed capture" in d.find_element(By.XPATH, article(DISCARD)).text)
    changed = state()
    preserved = changed["events"]["discard-review"]
    assert preserved == {**before["events"]["discard-review"], "corrected": True,
                         "reviewTitle": "A newer reviewed capture",
                         "state": {**before["events"]["discard-review"]["state"], "episode": 6}}
    assert not changed["decisions"] and not changed["queue"] and not changed["receipts"]
    # The target still offered the exact fresh control; the user's new press is required.
    press(DISCARD, DISCARD_BUTTON)
    final_discard = wait.until(lambda _: next((r for r in [state()] if r and
        "discard-review" not in r["events"] and len(r["decisions"])==1), False))
    assert final_discard["decisions"] == [[
        "not-media:anime:synthetic%20stale%20discard:generic-video%40https%3A%2F%2Freview-fixture.invalid",
        True,
    ]], final_discard["decisions"]

    # Mapping shares the fence. Hold a newer capture while the already-open form submits.
    press(UNIT, "Correct episode or chapter…")
    unit_input = lambda: driver.find_element(By.XPATH, article(UNIT)+"//input[@type='number']")
    unit_input().send_keys(Keys.CONTROL, "a")
    unit_input().send_keys("7")
    assert unit_input().get_property("value") == "7"
    overlap("unit-review", UNIT, "New unit context", "Save unit for this capture")
    conflict("Review the current numbers before saving your draft")
    mapped = state()["events"]["unit-review"]
    assert mapped["state"]["episode"] == 6 and not mapped.get("capturedUnit")
    assert unit_input().get_property("value") == "7"
    assert not button(UNIT, "Save unit for this capture").is_enabled()
    assert "Episode 6" in driver.find_element(By.XPATH, article(UNIT)).text
    press(UNIT, "Review current capture")
    press(UNIT, "Save unit for this capture")
    fresh_map = wait.until(lambda _: next((r for r in [state()] if r and
        r["events"]["unit-review"]["state"]["episode"]==7),False))
    captured = fresh_map["events"]["unit-review"]["capturedUnit"]
    assert captured["season"] == 1 and captured["episode"] == 6 and captured.get("chapter") is None, captured
    assert fresh_map["events"]["unit-review"]["reviewTitle"]=="New unit context"

    # The raw ledger must hold the original unreviewed release, and the popup
    # must be out of the preceding unit-edit form before starting this race.
    release_before = state()["events"]["release-review"]
    assert release_before == before["events"]["release-review"]
    assert release_before["state"]["chapter"] == 4
    assert release_before["releaseReview"] == "unreviewed"
    wait.until(lambda d: not d.find_elements(By.XPATH, article(UNIT) + "//input[@type='number']"))
    assert "Possible alternate release of chapter 4" in driver.find_element(By.XPATH, article(RELEASE)).text
    # Occurrence-only decisions never inherit an earlier release's stale authorization.
    overlap("release-review", RELEASE, "New release context", "Keep this occurrence local")
    conflict("This release changed or is no longer waiting for review")
    untouched = state()["events"]["release-review"]
    assert untouched["state"]["chapter"] == 6 and untouched["releaseReview"] == "unreviewed"
    changed_release = wait.until(lambda d: d.find_element(By.XPATH, article(RELEASE)))
    assert "Possible alternate release of chapter 6" in changed_release.text
    press(RELEASE,"Keep this occurrence local")
    final = wait.until(lambda _: next((r for r in [state()] if r and
        r["events"]["release-review"]["releaseReview"]=="kept-local"),False))
    assert final["events"]["release-review"]["status"] == "pending"
    assert final["events"]["release-review"]["reviewTitle"] == "New release context"
    assert final["events"]["unit-review"] == fresh_map["events"]["unit-review"]
    assert final["decisions"] == final_discard["decisions"]
    assert final["sessions"] == before["sessions"] and not final["queue"] and not final["receipts"]
    assert not HOSTS
    print(f"PASS installed Firefox {driver.capabilities['browserVersion']} confirmation-review: "
          "stale Not media kept the newer review and made no exclusion; fresh Not media saved only "
          "that exclusion; stale unit preserved the draft and fresh re-review applied it; stale "
          "MangaDex choice stayed pending until a fresh local-only decision, zero provider traffic")
    return {**readiness,"nativeCrossContext":True,"newerReviewPreserved":True,"noStaleTitleExclusion":True,
            "freshDiscardApplied":True,"unitDraftPreserved":True,"freshUnitReviewed":True,
            "newerReleasePreserved":True,"freshReleaseStayedLocal":True,
            "noAdditionalExclusions":True,"closedProxyConnects":0,"providerForwarding":0}
