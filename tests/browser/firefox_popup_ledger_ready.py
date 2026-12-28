"""Exercise the native History readiness fence before seeding popup controls."""
from selenium.webdriver.common.by import By

from firefox_package_proof import ADDON_ID


def open_review_history(driver, wait, navigate, route):
    # An installed, inert extension document shares the actual storage origin and
    # can hold the migration lock without starting the application UI itself.
    navigate("/icon/16.png?fixture=popup-ledger-fence")
    owner = driver.current_window_handle
    assert driver.execute_async_script("""
      const done=arguments[arguments.length-1];
      if(location.protocol!=='moz-extension:' || browser.runtime.id!==arguments[0] ||
         !navigator.locks){done(false);return;}
      navigator.locks.request('omni:ledger:migration',()=>new Promise(release=>{
        window.releasePopupLedgerFixture=release;done(true);
      })).catch(error=>done(String(error)));
    """, ADDON_ID) is True

    try:
        phase = driver.execute_async_script("""
          const done=arguments[arguments.length-1], op=indexedDB.open('omniscrobbler-ledger');
          // Do not create a schema if the real extension has not yet opened it.
          op.onupgradeneeded=()=>op.transaction.abort();
          op.onerror=()=>done(op.error?.name==='AbortError'?'fresh':'open-failed');
          op.onsuccess=()=>{
            const db=op.result, stores=['events','queue','receipts','sessions'];
            let tx;
            try{tx=db.transaction(['meta',...stores],'readwrite');}
            catch(error){db.close();done('schema-failed');return;}
            const counts=stores.map(store=>tx.objectStore(store).count());
            counts.at(-1).onsuccess=()=>{
              if(counts.some(count=>count.result!==0)){tx.abort();return;}
              // Background can finish migration just before this test owns the lock.
              // Reproduce the same missing marker only in the empty disposable ledger.
              // The test never writes a ready marker; the real migrator does that.
              tx.objectStore('meta').delete('migrationVersion');
            };
            tx.oncomplete=()=>{db.close();done('empty-uncommitted');};
            tx.onabort=()=>{db.close();done('unsafe');};
          };
        """)
        assert phase in ("fresh","empty-uncommitted"), (
            "Expected an empty disposable ledger before the readiness test: "+phase
        )

        navigate(route)
        peer = driver.current_window_handle
        wait.until(lambda d:d.execute_async_script("""
          const done=arguments[arguments.length-1];
          navigator.locks.query().then(l=>done(
            l.held.some(row=>row.name==='omni:ledger:migration') &&
            l.pending.some(row=>row.name==='omni:ledger:migration')));
        """), "History did not wait on the actual migration lock")
        text = driver.find_element(By.TAG_NAME, "body").text
        assert "Loading History" in text and "No scrobbles yet." not in text

        early = driver.execute_async_script("""
          const done=arguments[arguments.length-1], op=indexedDB.open('omniscrobbler-ledger');
          op.onupgradeneeded=()=>op.transaction.abort();
          op.onerror=()=>done(op.error?.name==='AbortError'?'no-schema':'open-failed');
          op.onsuccess=()=>{
            const db=op.result;
            let tx;
            try{tx=db.transaction(['events','meta'],'readwrite');}
            catch(error){db.close();done('schema-failed');return;}
            const marker=tx.objectStore('meta').get('migrationVersion');
            let outcome='read-failed';
            marker.onsuccess=()=>{
              if(marker.result?.value===1){outcome='unexpected-ready';return;}
              outcome='no-marker';tx.abort();
            };
            tx.oncomplete=()=>{db.close();done(outcome);};
            tx.onabort=()=>{db.close();done(outcome);};
          };
        """)
        assert early in ("no-schema","no-marker"), (
            "An early fixture seed was not fenced by the real migration: "+early
        )
    finally:
        driver.switch_to.window(owner)
        assert driver.execute_script("window.releasePopupLedgerFixture();return true;")

    driver.switch_to.window(peer)
    wait.until(lambda d:"No scrobbles yet." in d.find_element(By.TAG_NAME,"body").text,
               "History did not become ready after the real migration resumed")
    assert driver.execute_async_script("""
      const done=arguments[arguments.length-1], op=indexedDB.open('omniscrobbler-ledger');
      op.onupgradeneeded=()=>op.transaction.abort();op.onerror=()=>done(false);
      op.onsuccess=()=>{
        const db=op.result,tx=db.transaction('meta'),request=tx.objectStore('meta').get('migrationVersion');
        tx.oncomplete=()=>{db.close();done(request.result?.value===1);};
        tx.onabort=()=>{db.close();done(false);};
      };
    """) is True, "The application reported ready without a durable migration marker"
    return peer, {
        "nativeMigrationHeld": True,"historyLoadingNotEmpty": True,
        "earlySeedRejectedWithoutWrites": True,"realMarkerCommittedBeforeSeed": True,
    }
