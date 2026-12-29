"""Installed browser synthetic HTML PDF-viewer geometry, not a native PDF file or provider."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread
from time import monotonic, sleep
import json

from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.support import expected_conditions as EC
from selenium.webdriver.support.ui import Select
from firefox_bidi import MainRealm

TITLE = 'Synthetic PDF viewer'
BODY_MARKER = 'PDF_PAGE_BODY_MUST_NOT_PERSIST'
PATH = '/paper-viewer'


class Page(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path != PATH:
            self.send_error(404)
            return
        html = f'''<!doctype html><meta charset="utf-8"><title>{TITLE}</title>
        <style>
        body {{ margin: 0; min-height: 1800px; }}
        #viewer {{ position: relative; width: min(600px, 95vw); height: 420px; overflow:hidden; }}
        .page {{ box-sizing:border-box; position:absolute; left:0; top:0; }}
        #one {{ width:260px; height:205px; background:white; }}
        #buffer {{ position:absolute; inset:0; opacity:0; }}
        #two {{ top:30px; width:100%; height:340px; background:#f0f0f0; }}
        #viewer[data-phase=clip] #buffer {{ opacity:1; overflow:hidden; height:12px; }}
        #viewer[data-phase=tie] #buffer {{ opacity:1; left:270px; }}
        #viewer[data-phase=tie] #two {{ top:0; width:260px; height:205px; }}
        #viewer[data-phase=visible] #one {{ opacity:0; }}
        #viewer[data-phase=visible] #buffer {{ opacity:1; }}
        </style>
        <h1>{TITLE}</h1>
        <button id="clip" onclick="phase('clip')">Show clipped page</button>
        <button id="tie" onclick="phase('tie')">Show spread</button>
        <button id="visible" onclick="phase('visible')">Show second page</button>
        <button id="wake" onclick="window.scrollTo(0,window.scrollY+3)">Scroll document</button>
        <main id="viewer"><section id="one" class="page" data-page-number="1">{BODY_MARKER}</section>
        <div id="buffer"><section id="two" class="page" data-page-number="2">{BODY_MARKER}</section></div>
        </main>
        <script>function phase(value){{document.querySelector('#viewer').dataset.phase=value;
          window.scrollTo(0,window.scrollY+3);}}</script>'''.encode()
        self.send_response(200)
        self.send_header('Content-Type', 'text/html; charset=utf-8')
        self.send_header('Content-Length', str(len(html)))
        self.end_headers()
        self.wfile.write(html)

    def log_message(self, *_):
        pass


def run(driver, wait, navigate, grant, *, expect_hidden_bug):
    with ThreadingHTTPServer(('127.0.0.1', 0), Page) as server:
        Thread(target=server.serve_forever, daemon=True).start()
        try:
            _observe(driver, wait, navigate, grant, f'http://127.0.0.1:{server.server_port}', expect_hidden_bug)
        finally:
            server.shutdown()


def _observe(driver, wait, navigate, grant, origin, expect_hidden_bug):
    grant('http://127.0.0.1/*', allow=True)
    settings = driver.current_window_handle
    driver.switch_to.new_window('tab')
    viewer = driver.current_window_handle
    driver.get(origin + PATH)
    driver.switch_to.window(settings)
    probe = MainRealm(driver, '#sites')
    try:
        summary = wait.until(lambda d: d.find_element(By.XPATH,
            "//summary[normalize-space()='Custom video / reader connector wizard']"))
        summary.send_keys(Keys.ENTER)
        section = summary.find_element(By.XPATH, '..')

        def field(label, value):
            entry = section.find_element(By.XPATH, f".//label[contains(normalize-space(.),'{label}')]//input")
            entry.send_keys(Keys.CONTROL, 'a')
            entry.send_keys(value)

        def rows():
            result = json.loads(probe.evaluate("""browser.storage.local.get('pdf-observations:v1')
                .then(v=>JSON.stringify(v['pdf-observations:v1']??[]))"""))
            assert BODY_MARKER not in json.dumps(result)
            return result

        def observed(page=None):
            row = wait.until(lambda _: next((r for r in rows() if page is None or r['page'] == page), False))
            assert row['title'] == TITLE and row['url'] == origin + PATH and row['pages'] == 2
            assert 'qualified' not in row
            return row

        field('Site origin', origin)
        field('Page path pattern', PATH)
        field('Title CSS selector', 'h1')
        field('Video, audio or reading-content CSS selector', '#viewer')
        Select(section.find_element(By.TAG_NAME, 'select')).select_by_value('pdf')
        section.find_element(By.XPATH, ".//button[normalize-space()='Preview on open tab']").send_keys(Keys.ENTER)
        save = wait.until(lambda _: next((b for b in section.find_elements(By.XPATH,
            ".//button[normalize-space()='Save custom connector']") if b.is_enabled()), False))
        save.send_keys(Keys.ENTER)
        wait.until(lambda _: 'Local-only connector saved' in section.text)
        driver.switch_to.window(viewer)
        assert driver.execute_script("return document.hasFocus() && !document.querySelector('#two').checkVisibility({opacityProperty:true}) && document.querySelector('#two').getBoundingClientRect().width>0")
        driver.find_element(By.ID, 'wake').send_keys(Keys.ENTER)
        first = observed()
        if expect_hidden_bug:
            assert first['page'] == 2, 'predecessor did not reproduce the invisible preloaded page'
            driver.switch_to.window(settings)
            return

        assert first['page'] == 1, 'a hidden preloaded page displaced the actually visible page'
        driver.find_element(By.ID, 'clip').send_keys(Keys.ENTER)
        assert driver.execute_script("return document.querySelector('#two').checkVisibility({opacityProperty:true}) && document.querySelector('#two').getBoundingClientRect().top > document.querySelector('#buffer').getBoundingClientRect().bottom")
        clipped = wait.until(lambda _: next((r for r in rows() if r['at'] > first['at']), False))
        assert clipped['page'] == 1 and clipped['id'] == first['id'], clipped
        driver.find_element(By.ID, 'tie').send_keys(Keys.ENTER)
        assert driver.execute_script("""const a=document.getElementById('one').getBoundingClientRect(),b=document.getElementById('two').getBoundingClientRect();
          return a.height===b.height&&a.width===b.width&&a.bottom<innerHeight&&b.right<innerWidth;""")
        until = monotonic() + 1.5
        while monotonic() < until:
            assert rows() == [clipped], 'an equal visible spread moved the bookmark'
            sleep(0.15)
        driver.find_element(By.ID, 'visible').send_keys(Keys.ENTER)
        second = observed(2)
        assert second['id'] == first['id'] and second['dwellMs'] == 0 and second['lastPageAt'] == second['at']
        assert len(rows()) == 1

        navigate('/options.html#journal')
        summary = wait.until(lambda d: d.find_element(By.XPATH,
            "//summary[starts-with(normalize-space(),'Observed web PDF pages')]"))
        summary.send_keys(Keys.ENTER)
        panel = summary.find_element(By.XPATH, '..')
        wait.until(lambda _: 'Page 2 / 2' in panel.text)
        panel.find_element(By.XPATH, ".//button[normalize-space()='Remove page observation']").click()
        prompt = wait.until(EC.alert_is_present())
        assert prompt.text == 'Remove this local page observation? Disable its custom connector to stop future capture.'
        prompt.accept()
        wait.until(lambda _: rows() == [] and 'No local page observations.' in panel.text)
        assert probe.evaluate("""indexedDB.databases().then(dbs=>!dbs.some(d=>d.name==='omniscrobbler-ledger') ||
          new Promise((done,fail)=>{const op=indexedDB.open('omniscrobbler-ledger');op.onerror=()=>fail(op.error);
            op.onsuccess=()=>{const db=op.result,n=['events','sessions','queue','receipts'],tx=db.transaction(n);
              const counts=n.map(k=>tx.objectStore(k).count());
              tx.onabort=()=>{db.close();fail(tx.error);};
              tx.oncomplete=()=>{db.close();done(counts.every(c=>c.result===0));};
            };}))""") is True
    finally:
        probe.close()
