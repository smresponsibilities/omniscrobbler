"""Native Firefox private-window scope with a disposable profile and silent loopback video."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
from time import monotonic, sleep
import json
import subprocess

from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.support import expected_conditions as EC
from firefox_bidi import MainRealm


def run(driver, wait, navigate, decide_native_host_prompt, addon_id, *, expect_legacy):
    with TemporaryDirectory(prefix='omni-private-capture-') as scratch:
        fixture = Path(scratch) / 'fixture.webm'
        subprocess.run(['ffmpeg', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi',
                        '-i', 'color=c=blue:s=320x180:r=12', '-t', '80', '-an', '-c:v', 'libvpx-vp9',
                        str(fixture)], check=True)
        media = fixture.read_bytes()

        class Page(BaseHTTPRequestHandler):
            def do_GET(self):
                if self.path == '/fixture.webm':
                    mime, body = 'video/webm', media
                elif self.path in ('/regular', '/private'):
                    title = 'Regular synthetic fixture' if self.path == '/regular' else 'Private synthetic fixture'
                    mime = 'text/html; charset=utf-8'
                    body = f'''<!doctype html><title>{title}</title><h1>{title}</h1>
                      <video controls muted preload="auto" width="320" height="180" src="/fixture.webm"></video>
                      <button id="play" onclick="document.querySelector('video').play()">Play fixture</button>
                      <button id="pause" onclick="document.querySelector('video').pause()">Pause fixture</button>
                    '''.encode()
                else:
                    self.send_error(404)
                    return
                self.send_response(200)
                self.send_header('Content-Type', mime)
                self.send_header('Content-Length', str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, *_):
                pass

        with ThreadingHTTPServer(('127.0.0.1', 0), Page) as server:
            Thread(target=server.serve_forever, daemon=True).start()
            try:
                _journey(driver, wait, navigate, decide_native_host_prompt, addon_id,
                         f'http://127.0.0.1:{server.server_port}', expect_legacy)
            finally:
                server.shutdown()


def _journey(driver, wait, navigate, decide_native_host_prompt, addon_id, origin, expect_legacy):
    pattern = 'http://127.0.0.1/*'
    regular, private = origin + '/regular', origin + '/private'
    decide_native_host_prompt(pattern, allow=True)
    driver.switch_to.new_window('tab')
    driver.get('about:addons')
    wait.until(lambda d: d.execute_script("return typeof window.loadView==='function' && !!document.querySelector('#main>*')"))
    # Use the Add-ons Manager's own Details navigation and click the native control
    # in the predecessor only. No internal preference or grant database is edited.
    driver.execute_script("window.loadView('addons://detail/'+arguments[0])", addon_id)
    card = wait.until(lambda d: d.find_element(By.CSS_SELECTOR, f'addon-card[addon-id="{addon_id}"]'))
    assert 'OmniScrobbler' in card.text
    if expect_legacy:
        radio = wait.until(EC.element_to_be_clickable((By.CSS_SELECTOR,
            f'addon-card[addon-id="{addon_id}"] input[name="private-browsing"][value="1"]')))
        radio.click()
        wait.until(lambda d: any(radio.is_selected() for radio in d.find_elements(By.CSS_SELECTOR,
            f'addon-card[addon-id="{addon_id}"] input[name="private-browsing"][value="1"]')))
    else:
        wait.until(EC.visibility_of_element_located((By.CSS_SELECTOR,
            f'addon-card[addon-id="{addon_id}"] .addon-detail-row-private-browsing-disallowed')))
        assert not any(button.is_displayed() for button in card.find_elements(By.CSS_SELECTOR,
            'input[name="private-browsing"][value="1"]'))

    navigate('/options.html#preferences')
    settings = driver.current_window_handle
    probe = MainRealm(driver, '#preferences')
    try:
        assert probe.evaluate('browser.extension.isAllowedIncognitoAccess()') is expect_legacy
        wait.until(lambda _: probe.evaluate(f"""Promise.all([
          browser.permissions.contains({{origins:[{json.dumps(pattern)}]}}),
          browser.scripting.getRegisteredContentScripts(),
        ]).then(([grant,scripts])=>grant&&scripts.some(item=>item.id==={json.dumps(pattern)}))"""))

        def snapshot():
            return json.loads(probe.evaluate("""new Promise((done,fail)=>{
              const open=indexedDB.open('omniscrobbler-ledger');open.onerror=()=>fail(open.error);
              open.onsuccess=()=>{const db=open.result;
                const stores=['events','sessions','queue','receipts'];
                const tx=db.transaction(stores);const reads=stores.map(n=>tx.objectStore(n).getAll());
                tx.oncomplete=()=>{db.close();done(JSON.stringify(Object.fromEntries(
                  stores.map((n,i)=>[n,reads[i].result]))));};
                tx.onabort=()=>{db.close();fail(tx.error);};
              };
            })"""))

        def play(url):
            driver.get(url)
            assert driver.current_url == url, ("unexpected player document", driver.current_url)
            wait.until(EC.element_to_be_clickable((By.ID, 'play'))).send_keys(Keys.ENTER)
            wait.until(lambda d: d.execute_script("return document.querySelector('video').currentTime >= 1 && document.hasFocus()"))

        def publish(state):
            return [(row['id'],row['state']['url']) for row in state['events']]

        driver.switch_to.new_window('tab')
        regular_tab = driver.current_window_handle
        play(regular)
        original = wait.until(lambda _: next((row for row in snapshot()['events']
                                               if row['state']['url'] == regular), False))
        driver.find_element(By.ID,'pause').send_keys(Keys.ENTER)
        assert original['startedOnly'] is True
        prior_windows = set(driver.window_handles)
        driver.set_context('chrome')
        driver.execute_script('window.OpenBrowserWindow({private:true});')
        driver.set_context('content')
        driver.switch_to.window(wait.until(lambda d: next(iter(set(d.window_handles)-prior_windows),False)))
        try:
            driver.set_context('chrome')
            wait.until(lambda d: d.execute_script("""const {PrivateBrowsingUtils}=ChromeUtils.importESModule(
              'resource://gre/modules/PrivateBrowsingUtils.sys.mjs');
              return PrivateBrowsingUtils.isWindowPrivate(window) && gBrowserInit.delayedStartupFinished &&
                gBrowser.selectedBrowser.currentURI.spec.startsWith('about:privatebrowsing');"""))
        finally:
            driver.set_context('content')
        play(private)

        if expect_legacy:
            leaked = wait.until(lambda _: next((row for row in snapshot()['events']
                                                if row['state']['url'] == private), False))
            assert leaked['startedOnly'] and leaked['id'] != original['id']
            assert not snapshot()['queue'] and not snapshot()['receipts']
            driver.switch_to.window(settings)
            return

        # Check after the existing 10-second heartbeat interval. The genuine player
        # advances while the fixture verifies that neither store admits the private URL.
        wait.until(lambda d: d.execute_script("return document.querySelector('video').currentTime >= 11.5"))
        until = monotonic() + 2
        while monotonic() < until:
            observed = snapshot()
            assert publish(observed) == [(original['id'],regular)], publish(observed)
            assert all(row['url'] != private for row in observed['sessions']), observed['sessions']
            assert not observed['queue'] and not observed['receipts']
            sleep(0.2)
        assert not driver.execute_script("return !!document.querySelector('#omniscrobbler-toast-root')")
        driver.close()
        driver.switch_to.window(regular_tab)
        assert driver.current_url == regular
        driver.switch_to.window(settings)
    finally:
        probe.close()
