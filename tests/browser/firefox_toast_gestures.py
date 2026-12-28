"""Trusted browser input on the exact extension's real fullscreen notice."""
import json

from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys

from firefox_bidi import MainRealm


def prove_fullscreen_toast(driver, wait, snapshot, first, marker):
    original = first["events"][0]
    assert original.get("startedOnly") is True
    assert not original.get("reviewTitle")

    def host(d):
        return d.find_element(By.ID, "omniscrobbler-toast-root")

    def control(d, selector):
        result = host(d).shadow_root.find_element(By.CSS_SELECTOR, selector)
        return result if result.is_displayed() and result.is_enabled() else False

    def visible(d, label):
        return d.execute_script("""
          const host=document.querySelector('#omniscrobbler-toast-root[data-visible=true]');
          if (!host || host.parentElement!==document.fullscreenElement) return false;
          const card=host.shadowRoot?.querySelector('.card');
          const view=card?.getBoundingClientRect();
          return Boolean(card?.querySelector('.eyebrow')?.textContent===arguments[0] &&
            view?.width>0 && view?.height>0 && card.checkVisibility());
        """, label)

    wait.until(lambda d: host(d).get_attribute("data-visible") == "true", "No admitted playback notice")
    original_host = host(driver)
    driver.find_element(By.ID, "enter-fullscreen").click()
    wait.until(lambda d: d.execute_script("return document.fullscreenElement?.id==='fixture-player';"),
               "Trusted Fullscreen API user gesture did not enter native container fullscreen")
    wait.until(lambda d: visible(d, "Started"), "Started notice not rendered in the native fullscreen container")
    assert host(driver) == original_host
    wait.until(lambda d: control(d, '[data-action="edit"]')).click()
    field = wait.until(lambda d: control(d, '[aria-label="Title to review"]'))
    field.send_keys(Keys.CONTROL, "a")
    field.send_keys("Full screen keyboard review", Keys.ENTER)
    wait.until(lambda d: visible(d, "Title saved for review"), "Trusted Enter did not save a title")

    wait.until(lambda d: control(d, '[data-action="edit"]')).click()
    field = wait.until(lambda d: control(d, '[aria-label="Title to review"]'))
    assert field.get_property("value") == "Full screen keyboard review"
    field.send_keys(Keys.CONTROL, "a")
    field.send_keys("Full screen pointer review")
    wait.until(lambda d: control(d, '[data-action="save-review"]')).click()
    wait.until(lambda d: d.execute_script("""
      const notice=document.getElementById('omniscrobbler-toast-root');
      return notice?.shadowRoot?.querySelector('.title')?.textContent;
    """) == "Full screen pointer review", "Trusted pointer Save did not save a title")

    driver.find_element(By.ID, "exit-fullscreen").click()
    wait.until(lambda d: d.execute_script("""
      const notice=document.getElementById('omniscrobbler-toast-root');
      return !document.fullscreenElement && notice?.parentElement===document.body;
    """), "The existing notice did not return to the ordinary document")
    assert host(driver) == original_host
    # Keep the real editor open while another trusted extension context commits a newer title.
    player = driver.current_window_handle
    peer = None
    for handle in driver.window_handles:
        if handle == player:
            continue
        driver.switch_to.window(handle)
        if driver.current_url.endswith("/options.html#history"):
            peer = MainRealm(driver, "/options.html#history")
            break
    assert peer is not None, "Could not find the installed options peer"
    driver.switch_to.window(player)
    private_title = "Newer review from the private extension panel"
    stale_draft = "Older on-page title draft"
    try:
        wait.until(lambda d: control(d, '[data-action="edit"]')).click()
        field = wait.until(lambda d: control(d, '[aria-label="Title to review"]'))
        field.send_keys(Keys.CONTROL, "a")
        field.send_keys(stale_draft)
        assert field.get_property("value") == stale_draft
        assert peer.evaluate(f"""new Promise((done,fail)=>{{
          const [id,title]={json.dumps([original["id"], private_title])};
          const open=indexedDB.open('omniscrobbler-ledger');open.onerror=()=>fail(open.error);
          open.onsuccess=()=>{{
            const db=open.result,tx=db.transaction('events','readwrite'),rows=tx.objectStore('events');
            const read=rows.get(id);
            tx.oncomplete=()=>{{db.close();done(true);}};
            tx.onabort=()=>{{db.close();fail(tx.error);}};
            read.onsuccess=()=>{{
              const row=read.result;
              if(!row?.startedOnly||row.reviewTitle!=='Full screen pointer review'){{tx.abort();return;}}
              rows.put({{...row,reviewTitle:title}});
            }};
          }};
        }})""") is True

        def stale_refused(d):
            return "Capture changed or is no longer editable" in (
                host(d).shadow_root.find_element(By.CSS_SELECTOR, ".review [role=status]").text)
        field.send_keys(Keys.ENTER)
        wait.until(stale_refused)
        assert field.is_displayed() and field.get_property("value") == stale_draft
        wait.until(lambda d: control(d, '[data-action="save-review"]')).click()
        wait.until(stale_refused)
        assert driver.execute_script("""
          return !document.getElementById('omniscrobbler-toast-root').shadowRoot.textContent
            .includes(arguments[0]) && [...document.getElementById('omniscrobbler-toast-root')
            .shadowRoot.querySelectorAll('input')].every(input=>input.value!==arguments[0]);
        """, private_title)
        after_conflict = snapshot()
        assert after_conflict["q"] == after_conflict["r"] == 0
        assert after_conflict["events"][0]["reviewTitle"] == private_title, after_conflict
        field.send_keys(Keys.ESCAPE)
    finally:
        peer.close()
    wait.until(lambda d: control(d, '[data-action="dismiss"]')).click()
    wait.until(lambda d: host(d).get_attribute("data-visible") == "false")
    assert driver.execute_script("return window.fixture.marker") == marker

    after = snapshot()
    assert len(after["events"]) == 1 and after["q"] == after["r"] == 0
    edited = after["events"][0]
    assert edited["id"] == original["id"]
    assert edited["state"]["rawTitle"] == original["state"]["rawTitle"]
    assert edited["reviewTitle"] == private_title
    assert edited.get("startedOnly") and edited["status"] == "pending"
    return {
        "trustedKeyboardTitleReview": True, "trustedPointerTitleReview": True,
        "nativeContainerFullscreen": True, "sameToastAfterExit": True, "dismissed": True,
        "sameDocument": True, "sameHistoryOccurrence": True, "originalTitlePreserved": True,
        "staleTitleRejected": True, "staleDraftRetained": True, "newerPrivateTitlePreserved": True,
        "privateTitleAbsentFromPage": True, "secondStaleAttemptRejected": True,
        "queueRows": after["q"], "deliveryReceipts": after["r"],
    }
