"""Installed Options Learning: native confirmations must protect newly persisted local evidence."""
import json

from selenium.common.exceptions import StaleElementReferenceException
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.support import expected_conditions as EC
from selenium.webdriver.support.ui import Select

from firefox_bidi import MainRealm
from firefox_lookup_policy import HOSTS, RELEASE_FIRST
from firefox_package_proof import ADDON_ID

MANUAL = "Fixture manual course"
APPEND = "Fixture append course"
OTHER = "Fixture unrelated course"
DRAFT = "Draft kept in the older tab"
NEW_LESSON = "Peer's newly saved lesson"
LOCK = "omni:storage:learning-route"


def run(driver, wait, navigate):
    RELEASE_FIRST.set()
    navigate("/options.html?fixture=learning-delete-bootstrap#learning")

    def evaluate(source):
        realm = MainRealm(driver, "#learning")
        try:
            return realm.evaluate(source)
        finally:
            realm.close()

    assert evaluate("""(async()=>{
      const lesson=(id,title,extra={})=>({id,title,manualDone:false,observedDone:false,
        position:0,...extra});
      await browser.storage.local.set({'learning:v1':{version:1,courses:[
        {id:'manual',title:'Fixture manual course',lessons:[
          lesson('old','Fixture original lesson'),lesson('sibling','Fixture sibling',{manualDone:true})]},
        {id:'append',title:'Fixture append course',lessons:[]},
        {id:'other',title:'Fixture unrelated course',lessons:[
          lesson('other-lesson','Independent lesson',{observedDone:true,position:23,duration:30})]},
      ]}});
      return new Promise((ok,no)=>{
        const open=indexedDB.open('omniscrobbler-ledger');
        open.onerror=()=>no(open.error);
        open.onsuccess=()=>{
          const db=open.result,tx=db.transaction(['events'],'readwrite'),now=Date.now();
          tx.objectStore('events').add({
            id:'independent-learning-history-fixture',createdAt:now,startedOnly:true,status:'pending',
            delivered:{},attempts:0,state:{connectorId:'youtube',kind:'show',rawTitle:'Unrelated local History',
              url:'https://www.youtube.com/watch?v=wxyzabcdef0',position:3,duration:100,progress:0.03,
              paused:true,capturedAt:now}
          });
          tx.oncomplete=()=>{db.close();ok(true);};
          tx.onabort=()=>{db.close();no(tx.error);};
        };
      });
    })()""") is True

    def state():
        return json.loads(evaluate("browser.storage.local.get('learning:v1').then(r=>JSON.stringify(r['learning:v1']))"))

    def stored_course(id):
        return next((course for course in state()["courses"] if course["id"]==id),None)

    def open_course(id, title, side):
        navigate(f"/options.html?fixture=learning-delete-{id}-{side}#learning")
        select = wait.until(lambda d:d.find_element(By.CSS_SELECTOR,"select[aria-label='Course']"))
        Select(select).select_by_value(id)
        wait.until(lambda d:d.find_element(By.XPATH,"//h2[normalize-space()="+json.dumps(title)+"]"))
        return driver.current_window_handle

    def button(name, prefix=""):
        path = prefix+"//button[normalize-space()="+json.dumps(name,ensure_ascii=False)+"]"
        def ready(d):
            try:
                return next((node for node in d.find_elements(By.XPATH,path)
                             if node.is_displayed() and node.is_enabled()), False)
            except StaleElementReferenceException:
                return False
        return wait.until(ready,name)

    def expect_text(text):
        wait.until(lambda d:d.execute_script(
            r"return Array.from(document.querySelectorAll('p')).some(n=>n.getClientRects().length"
            r"&&n.textContent.replace(/\s+/g,' ').includes(arguments[0]));",text),text)

    def lesson_title():
        return wait.until(lambda d:d.find_element(By.XPATH,
            "//label[starts-with(normalize-space(),'Lesson title')]/input"))

    def original_scope():
        return "//div[contains(@class,'card')][strong[contains(normalize-space(),'Fixture original lesson')]]"

    def original_checkbox():
        return wait.until(lambda d:d.find_element(By.XPATH,original_scope()+
            "//label[contains(normalize-space(),'Self-reported complete')]/input"))

    def confirm(action, accept=True, scope=""):
        button(action,scope).send_keys(Keys.ENTER)
        dialog = wait.until(EC.alert_is_present())
        text = ("Remove this lesson and its local learning evidence?" if action=="Remove lesson" else
                "Delete this course and its lessons? Existing scrobble history is unchanged.")
        assert dialog.text==text, dialog.text
        (dialog.accept if accept else dialog.dismiss)()

    def hold():
        assert evaluate("""new Promise((ok,no)=>{
          navigator.locks.request('omni:storage:learning-route',()=>new Promise(release=>{
            window.releaseFirstLearningDelete=release;ok(true);
          })).catch(no);
        })""") is True

    def pending(count):
        return evaluate("navigator.locks.query().then(r=>r.pending.filter("
                        f"row=>row.name==={json.dumps(LOCK)}).length==={count})")

    def queue_witness():
        assert evaluate("""(()=>{
          window.learningDeletionWitness=false;
          navigator.locks.request('omni:storage:learning-route',()=>new Promise(release=>{
            window.releaseLearningDeletionWitness=release; window.learningDeletionWitness=true;
          }));
          return true;
        })()""") is True
        wait.until(lambda _:pending(2))

    def release_initial():
        assert evaluate("(window.releaseFirstLearningDelete(),true)") is True
        wait.until(lambda _:evaluate("window.learningDeletionWitness"))

    def release_witness():
        assert evaluate("(window.releaseLearningDeletionWitness(),true)") is True

    manual = open_course("manual",MANUAL,"older")
    lesson_title().send_keys(DRAFT)
    peer = open_course("manual",MANUAL,"peer")
    hold()
    checkbox=original_checkbox()
    assert not checkbox.is_selected()
    checkbox.send_keys(Keys.SPACE)
    wait.until(lambda _:pending(1))
    queue_witness()
    driver.switch_to.window(manual)
    assert not original_checkbox().is_selected()
    confirm("Remove lesson",scope=original_scope())
    wait.until(lambda _:pending(3))
    driver.switch_to.window(peer)
    release_initial()
    latest = stored_course("manual")
    assert [(row["id"], row["manualDone"]) for row in latest["lessons"]]==[("old",True),("sibling",True)]
    release_witness()
    driver.switch_to.window(manual)
    expect_text("Nothing was deleted.")
    assert original_checkbox().is_selected() and stored_course("manual")==latest
    assert lesson_title().get_property("value")==DRAFT
    confirm("Remove lesson",accept=False,scope=original_scope())
    assert stored_course("manual")==latest
    confirm("Remove lesson",scope=original_scope())
    expect_text("Lesson removed.")
    assert stored_course("manual")["lessons"]==[latest["lessons"][1]]
    assert lesson_title().get_property("value")==DRAFT

    append = open_course("append",APPEND,"older")
    peer = open_course("append",APPEND,"peer")
    hold()
    lesson_title().send_keys(NEW_LESSON)
    button("Add lesson").send_keys(Keys.ENTER)
    wait.until(lambda _:pending(1))
    queue_witness()
    driver.switch_to.window(append)
    expect_text("0 / 0 lessons marked complete")
    confirm("Delete course")
    wait.until(lambda _:pending(3))
    driver.switch_to.window(peer)
    release_initial()
    newest=stored_course("append")
    assert [row["title"] for row in newest["lessons"]]==[NEW_LESSON]
    release_witness()
    driver.switch_to.window(append)
    expect_text("Nothing was deleted.")
    wait.until(lambda d:d.find_element(By.XPATH,"//strong[contains(normalize-space(),"+json.dumps(NEW_LESSON)+")]"))
    assert stored_course("append")==newest
    confirm("Delete course",accept=False)
    assert stored_course("append")==newest
    confirm("Delete course")
    expect_text("Course deleted.")
    assert stored_course("append") is None
    persisted=state()
    assert [row["id"] for row in persisted["courses"]]==["manual","other"]
    assert stored_course("other")["lessons"][0]["position"]==23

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
    open_course("other",OTHER,"restart")
    expect_text("Saved position: 23 / 30 seconds")
    assert state()==persisted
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
    assert preserved=={"ids":["independent-learning-history-fixture"],"counts":[0,0],"origins":[]} and not HOSTS
    print(f"PASS installed Firefox {driver.capabilities['browserVersion']} learning-delete-review: "
          "peer completion and newly added lesson proved before queued stale confirmations, "
          "fresh/cancel controls preserved unrelated evidence, native restart and no provider traffic")
    return {"nativeTwoTabConfirmations":True,"peerCompletionWrittenBeforeStaleRemove":True,
            "peerNewChildWrittenBeforeStaleCourseDelete":True,"staleLessonRemovalRejected":True,
            "staleCourseDeletionRejected":True,"courseDraftKept":True,"nativeCancelHonored":True,
            "freshLessonRemoval":True,"freshCourseDeletion":True,"unrelatedCourseProgressAndHistoryRetained":True,
            "nativeAddonRestart":True,"restartLearningStateRetained":True,"ordinaryHistoryRows":1,
            "noHostGrants":True,"closedProxyConnects":0,"providerForwarding":0}
