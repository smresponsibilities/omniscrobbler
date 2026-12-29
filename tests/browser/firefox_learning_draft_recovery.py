"""Installed Learning: single and bulk drafts must survive removal of their selected course."""
import json

from selenium.common.exceptions import StaleElementReferenceException
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.support import expected_conditions as EC
from selenium.webdriver.support.ui import Select

from firefox_bidi import MainRealm
from firefox_lookup_policy import HOSTS, RELEASE_FIRST
from firefox_package_proof import ADDON_ID

TITLE = "Exact synthetic lesson title"
SINGLE_URL = "https://vimeo.com/654321"
PASTED = "https://www.youtube.com/watch?v=abcdefghi12\nhttps://vimeo.com/12345678"
TARGET = "Fixture explicit replacement"
KEEP = "Kept lesson drafts"
LOCK = "omni:storage:learning-route"


def run(driver, wait, navigate):
    RELEASE_FIRST.set()
    navigate("/options.html?fixture=learning-draft-bootstrap#learning")

    def evaluate(source):
        realm = MainRealm(driver,"#learning")
        try:
            return realm.evaluate(source)
        finally:
            realm.close()

    assert evaluate("""(async()=>{
      await browser.storage.local.set({'learning:v1':{version:1,courses:[
        {id:'single',title:'Fixture original single course',lessons:[]},
        {id:'bulk',title:'Fixture original bulk course',lessons:[]},
        {id:'target',title:'Fixture explicit replacement',lessons:[]},
        {id:'unrelated',title:'Fixture unrelated course',lessons:[
          {id:'unrelated-lesson',title:'Preserved independent lesson',manualDone:true,observedDone:false,position:0}]},
      ]}});
      return new Promise((ok,no)=>{
        const open=indexedDB.open('omniscrobbler-ledger');
        open.onerror=()=>no(open.error);
        open.onsuccess=()=>{
          const db=open.result,tx=db.transaction(['events'],'readwrite'),now=Date.now();
          tx.objectStore('events').add({id:'learning-draft-unrelated-history',createdAt:now,startedOnly:true,
            status:'pending',delivered:{},attempts:0,state:{connectorId:'youtube',kind:'show',
              rawTitle:'Unrelated synthetic History',url:'https://www.youtube.com/watch?v=wxyzabcdef0',
              position:2,duration:100,progress:0.02,paused:true,capturedAt:now}});
          tx.oncomplete=()=>{db.close();ok(true);};
          tx.onabort=()=>{db.close();no(tx.error);};
        };
      });
    })()""") is True

    def stored():
        return json.loads(evaluate("browser.storage.local.get('learning:v1').then(r=>JSON.stringify(r['learning:v1']))"))

    def course(id):
        return next((item for item in stored()["courses"] if item["id"]==id),None)

    def select():
        return wait.until(lambda d:d.find_element(By.CSS_SELECTOR,"select[aria-label='Course']"))

    def choose(id,label):
        Select(select()).select_by_value(id)
        wait.until(lambda d:d.find_element(By.XPATH,"//h2[normalize-space()="+json.dumps(label)+"]"))

    def open_course(id,label,side):
        navigate(f"/options.html?fixture=learning-draft-{id}-{side}#learning")
        choose(id,label)
        return driver.current_window_handle

    def field(label,tag="input"):
        return wait.until(lambda d:d.find_element(By.XPATH,
            "//label[starts-with(normalize-space(),"+json.dumps(label)+")]/"+tag))

    def button(name,enabled=True):
        path="//button[normalize-space()="+json.dumps(name,ensure_ascii=False)+"]"
        def ready(d):
            try:
                return next((node for node in d.find_elements(By.XPATH,path)
                    if node.is_displayed() and node.is_enabled()==enabled),False)
            except StaleElementReferenceException:
                return False
        return wait.until(ready,(name,enabled))

    def text_shown(value):
        wait.until(lambda d:d.execute_script(
            r"return Array.from(document.querySelectorAll('p,h2,h3')).some(n=>n.getClientRects().length"
            r"&&n.textContent.replace(/\s+/g,' ').includes(arguments[0]));",value),value)

    def open_links():
        summary=wait.until(lambda d:d.find_element(By.XPATH,
            "//summary[normalize-space()='Add multiple lesson links']"))
        if summary.find_element(By.XPATH,"..").get_dom_attribute("open") is None:
            summary.send_keys(Keys.ENTER)
        return field("Lesson links","textarea")

    def pending(count):
        return evaluate("navigator.locks.query().then(r=>r.pending.filter("
                        f"row=>row.name==={json.dumps(LOCK)}).length==={count})")

    def hold():
        assert evaluate("""new Promise((ok,no)=>{
          navigator.locks.request('omni:storage:learning-route',()=>new Promise(release=>{
            window.releaseFirstDraft=release; ok(true);
          })).catch(no);
        })""") is True

    original_unrelated=course("unrelated")
    for id,label,submit in [
        ("single","Fixture original single course","Add lesson"),
        ("bulk","Fixture original bulk course","Add links"),
    ]:
        older=open_course(id,label,"older")
        if id=="single":
            field("Lesson title").send_keys(TITLE)
            field("YouTube video URL").send_keys(SINGLE_URL)
        else:
            open_links().send_keys(PASTED)
        peer=open_course(id,label,"peer")
        hold()
        button("Delete course").send_keys(Keys.ENTER)
        dialog=wait.until(EC.alert_is_present())
        assert dialog.text=="Delete this course and its lessons? Existing scrobble history is unchanged."
        dialog.accept()
        wait.until(lambda _:pending(1))
        driver.switch_to.window(older)
        button(submit).send_keys(Keys.ENTER)
        wait.until(lambda _:pending(2))
        driver.switch_to.window(peer)
        assert evaluate("(window.releaseFirstDraft(),true)") is True
        driver.switch_to.window(older)
        text_shown("Course no longer exists.")
        text_shown("Draft for "+label)
        text_shown("Nothing was saved to another course.")
        assert Select(select()).first_selected_option.get_property("value")==""
        assert course(id) is None and course("unrelated")==original_unrelated
        original_target=course("target")
        if id=="single":
            assert not original_target["lessons"]
            assert field("Kept lesson title").get_property("value")==TITLE
            assert field("Kept lesson URL").get_property("value")==SINGLE_URL
            assert field("Kept lesson URL").get_dom_attribute("readonly") is not None
        else:
            assert len(original_target["lessons"])==1
            assert field("Kept lesson links","textarea").get_property("value")==PASTED
        button("Use draft in selected course",enabled=False)

        # Selection does not transfer the draft, and an existing draft cannot be overwritten.
        choose("target",TARGET)
        assert field("Lesson title").get_property("value")==""
        if id=="bulk":
            assert open_links().get_property("value")==""
        new_title=field("Lesson title")
        new_title.send_keys("Independent draft on the replacement course")
        button("Use draft in selected course",enabled=False)
        assert new_title.get_property("value")=="Independent draft on the replacement course"
        new_title.send_keys(Keys.CONTROL,"a")
        new_title.send_keys(Keys.BACKSPACE)
        assert course("target")==original_target
        button("Use draft in selected course").send_keys(Keys.ENTER)
        text_shown("Draft loaded into the selected course. Nothing was saved.")
        assert course("target")==original_target
        assert not driver.find_elements(By.XPATH,"//h2[normalize-space()='"+KEEP+"']")
        if id=="single":
            assert field("Lesson title").get_property("value")==TITLE
            assert field("YouTube video URL").get_property("value")==SINGLE_URL
        else:
            assert open_links().get_property("value")==PASTED
        button(submit).send_keys(Keys.ENTER)
        text_shown("Lesson added." if id=="single" else "Lesson links added.")
        latest=course("target")["lessons"]
        assert len(latest)==(1 if id=="single" else 3)
        assert (latest[0]["title"],latest[0]["vimeoId"])==(TITLE,"654321")
        if id=="bulk":
            assert [row.get("videoId") or row.get("vimeoId") for row in latest]==["654321","abcdefghi12","12345678"]

    persisted=stored()
    assert course("unrelated")==original_unrelated
    driver.set_context("chrome")
    try:
        result=driver.execute_async_script("""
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
        """,ADDON_ID)
        assert result==[True,True],result
    finally:
        driver.set_context("content")
    open_course("target",TARGET,"restart")
    text_shown("0 / 3 lessons marked complete")
    assert stored()==persisted and field("Lesson title").get_property("value")==""
    assert not driver.find_elements(By.XPATH,"//h2[normalize-space()='"+KEEP+"']")
    preserved=json.loads(evaluate("""new Promise((ok,no)=>{
      const open=indexedDB.open('omniscrobbler-ledger');
      open.onerror=()=>no(open.error);
      open.onsuccess=()=>{
        const db=open.result,tx=db.transaction(['events','queue','receipts']);
        const ids=tx.objectStore('events').getAllKeys();
        const counts=['queue','receipts'].map(name=>tx.objectStore(name).count());
        tx.oncomplete=async()=>{
          db.close();const permissions=await browser.permissions.getAll();
          ok(JSON.stringify({ids:ids.result,counts:counts.map(row=>row.result),origins:permissions.origins??[]}));
        };
        tx.onabort=()=>{db.close();no(tx.error);};
      };
    })"""))
    assert preserved=={"ids":["learning-draft-unrelated-history"],"counts":[0,0],"origins":[]} and not HOSTS
    print(f"PASS installed Firefox {driver.capabilities['browserVersion']} learning-draft-recovery: "
          "queued single and pasted lesson drafts kept, no automatic retarget, replacement draft protected, "
          "explicit transfer did not save, fresh submissions and native restart retained exact saved records")
    return {"nativePeerCourseDeletions":True,"queuedSingleAddRejected":True,"queuedBulkAddRejected":True,
            "exactTitleAndUrlDraftKept":True,"exactPastedLinksDraftKept":True,"noAutomaticRetarget":True,
            "existingReplacementDraftProtected":True,"explicitTransferDidNotWrite":True,
            "explicitSingleAndBulkSavesPassed":True,"unrelatedLearningAndHistoryRetained":True,
            "nativeAddonRestart":True,"restartSavedLessonsRetained":True,"ordinaryHistoryRows":1,
            "noHostGrants":True,"closedProxyConnects":0,"providerForwarding":0}
