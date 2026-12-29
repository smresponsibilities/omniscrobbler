"""One exact installed local-only video → article journey against the shared loopback fixture."""
import json
import os
from pathlib import Path
from subprocess import PIPE, Popen
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.support.ui import Select
from firefox_bidi import MainRealm

SCOPE = 'http://127.0.0.1/*'


def run(driver, wait, navigate, grant):
    fixture = Path(__file__).with_name("structured-journal-fixture.cjs")
    with Popen(["node", str(fixture), os.environ["E2_STRUCTURED_MEDIA"]], stdout=PIPE, text=True) as process:
        try:
            config = json.loads(process.stdout.readline())
            return observe(driver, wait, navigate, grant, config)
        finally:
            process.terminate()
            process.wait(timeout=8)


def observe(driver, wait, navigate, grant, fixture):
    origin = fixture["origin"]
    assert origin.startswith("http://127.0.0.1:")
    driver.switch_to.new_window('tab')
    player = driver.current_window_handle
    driver.get(origin + fixture["videoPath"])
    video_marker = driver.execute_script("return window.fixtureWitness")
    grant(SCOPE, allow=False)
    navigate('/options.html#sites')
    settings = driver.current_window_handle
    probe = MainRealm(driver, '#sites')
    try:
        def read():
            state = json.loads(probe.evaluate("""
                Promise.all([
                    browser.storage.local.get(['longform:v1','custom-video:v1','queue','history','music-capture:v1']),
                    indexedDB.databases().then(dbs => !dbs.some(db => db.name==='omniscrobbler-ledger') ? [0,0,0] :
                        new Promise((resolve,reject)=>{
                            const r=indexedDB.open('omniscrobbler-ledger');
                            r.onerror=()=>reject(r.error);
                            r.onsuccess=()=>{
                                const db=r.result, tx=db.transaction(['events','queue','receipts']);
                                const counts=['events','queue','receipts'].map(name=>tx.objectStore(name).count());
                                tx.oncomplete=()=>{db.close();resolve(counts.map(x=>x.result));};
                                tx.onabort=()=>{db.close();reject(tx.error);};
                            };
                        }))
                ]).then(([data,counts])=>JSON.stringify({
                    rows:data['longform:v1']??[], rules:data['custom-video:v1']??[],
                    history:data.history??[],queue:data.queue??[],music:data['music-capture:v1']??null,counts
                }));
            """))
            assert state["counts"] == [0, 0, 0] and state["history"] == [] and state["queue"] == [] and not state["music"]
            return state

        def play():
            driver.switch_to.window(player)
            wait.until(lambda d: d.execute_script("return document.querySelector('#media').readyState>=3"))
            driver.find_element(By.ID, 'play').send_keys(Keys.ENTER)
            wait.until(lambda d: d.execute_script("return !document.querySelector('#media').paused"))
            driver.execute_script("window.dispatchEvent(new Event('scroll'))")

        def advance(seconds):
            start = driver.execute_script("return document.querySelector('#media').currentTime")
            wait.until(lambda d: d.execute_script("const m=document.querySelector('#media');return !m.paused&&m.currentTime>arguments[0]", start + seconds))
            driver.execute_script("window.dispatchEvent(new Event('scroll'))")

        def choose(kind, path, title, replace=False):
            driver.switch_to.window(settings)
            summary = driver.find_element(By.XPATH, "//summary[normalize-space()='Custom video / reader connector wizard']")
            if not summary.find_element(By.XPATH, '..').get_attribute('open'):
                summary.send_keys(Keys.ENTER)
            wizard = summary.find_element(By.XPATH, '..')
            if replace:
                wizard.find_element(By.XPATH, ".//button[normalize-space()='Edit connector']").click()
            for label, value in [('Site origin', origin), ('Page path pattern', path)]:
                field = wizard.find_element(By.XPATH, f".//label[contains(normalize-space(.),'{label}')]//input")
                field.send_keys(Keys.CONTROL, 'a')
                field.send_keys(value)
            Select(wizard.find_element(By.TAG_NAME, 'select')).select_by_value(kind)
            preview = wizard.find_element(By.XPATH, ".//button[normalize-space()='Preview on open tab']")
            save = wizard.find_element(By.XPATH, ".//button[normalize-space()='Save custom connector']")
            assert not save.is_enabled()
            preview.send_keys(Keys.ENTER)
            wait.until(lambda _: save.is_enabled() and title in wizard.text)
            save.send_keys(Keys.ENTER)
            wait.until(lambda _: 'Local-only connector saved' in wizard.text)
            wait.until(lambda _: any(r.get('kind') == kind for r in read()['rules']))

        def row(kind):
            return next((r for r in read()['rows'] if r['category'] == kind), None)

        play()
        advance(1)
        assert read()['rows'] == []
        driver.find_element(By.ID, 'pause').send_keys(Keys.ENTER)
        grant(SCOPE, allow=True)
        play()
        advance(2)
        assert read()['rows'] == [] and read()['rules'] == []
        driver.find_element(By.ID, 'pause').send_keys(Keys.ENTER)

        choose('structured-video-fallback', fixture['videoPath'], fixture['videoTitle'])
        play()
        first = wait.until(lambda _: row('video'))
        assert first['title'] == fixture['videoTitle'] and first['url'] == origin + fixture['videoPath']
        assert driver.execute_script("return window.fixtureWitness") == video_marker
        departed = driver.execute_script("history.pushState(null,'','?fixture=offscope');return document.querySelector('#media').currentTime")
        excluded = row('video')
        advance(3)
        assert row('video') == excluded
        midpoint = (departed + driver.execute_script("return document.querySelector('#media').currentTime")) / 2
        driver.execute_script("history.back()")
        wait.until(lambda d: d.execute_script("return location.search === ''"))
        recovered = wait.until(lambda _: (r if (r := row('video')) and r['position'] > excluded['position'] else False))
        assert recovered['id'] == first['id'] and not any(a <= midpoint <= b for a,b in recovered['intervals'])
        driver.get(origin + fixture['articlePath'])
        choose('structured-reading-fallback', fixture['articlePath'], fixture['articleTitle'], replace=True)
        driver.switch_to.window(player)
        driver.execute_script("window.scrollTo(0,500);window.dispatchEvent(new Event('scroll'))")
        article = wait.until(lambda _: (r if (r := row('article')) and r['progress'] > 0 else False))
        assert article['title'] == fixture['articleTitle'] and article['url'] == origin + fixture['articlePath']
        driver.execute_script("history.pushState(null,'','?fixture=offscope');window.scrollTo(0,1000);window.dispatchEvent(new Event('scroll'))")
        article_excluded = row('article')
        # A real foreground interval exceeds a heartbeat while the page is ineligible.
        driver.execute_async_script("setTimeout(arguments[0], 1200)")
        assert row('article') == article_excluded
        driver.execute_script("history.back()")
        wait.until(lambda d: d.execute_script("return location.search === ''"))
        driver.execute_script("window.scrollTo(0,300);window.dispatchEvent(new Event('scroll'))")
        article_recovered = wait.until(lambda _: (r if (r := row('article')) and r['progress'] != article_excluded['progress'] else False))
        assert article_recovered['id'] == article['id']
        assert article_recovered['dwellMs'] == article_excluded['dwellMs'], 'Out-of-scope article dwell was credited'

        driver.switch_to.window(settings)
        driver.find_element(By.XPATH, "//button[starts-with(normalize-space(),'Manage tracked sites')]").click()
        driver.find_element(By.XPATH, f"//button[@aria-label='Revoke {SCOPE}']").click()
        wait.until(lambda d: d.execute_async_script("""
            const [pattern,done]=arguments;
            browser.permissions.contains({origins:[pattern]}).then(value=>done(!value));
        """, SCOPE) and not read()['rules'])
        retained = read()['rows']
        grant(SCOPE, allow=True)
        driver.switch_to.window(player)
        driver.execute_script("window.scrollTo(0,1000);window.dispatchEvent(new Event('scroll'))")
        driver.execute_async_script("setTimeout(arguments[0], 1000)")
        assert read()['rows'] == retained and not read()['rules'] and len(retained) == 2
        navigate('/options.html#journal')
        summary = wait.until(lambda d: d.find_element(
            By.XPATH, "//summary[starts-with(normalize-space(),'Audio, podcasts')]"))
        summary.send_keys(Keys.ENTER)
        journal = summary.find_element(By.XPATH, '..')
        wait.until(lambda _: fixture['videoTitle'] + ' · video' in journal.text and
                   fixture['articleTitle'] + ' · article' in journal.text)
        return dict(nativeDeny=True, nativeAllow=True, absentBeforeRule=True, videoObserved=True,
                    articleObserved=True, wrongPageIgnored=True, videoGapNotCredited=True,
                    articleGapNotCredited=True, revokedRuleRemoved=True, regrantDidNotRestoreRule=True,
                    journalRows=2, ordinaryHistoryRows=0)
    finally:
        probe.close()
