"""Real installed Firefox custom audio wizard and revocation using only a local tone."""
from array import array
from contextlib import ExitStack, contextmanager
import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from io import BytesIO
from math import pi, sin
import os
from pathlib import Path
import shutil
import socket
from subprocess import DEVNULL, Popen, TimeoutExpired, run as run_process
from tempfile import TemporaryDirectory
from time import monotonic, sleep
from unittest.mock import patch
from threading import Thread
import wave

from selenium.common.exceptions import TimeoutException
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.support.ui import Select

from firefox_bidi import MainRealm

TITLE = 'Local audio fixture'
PATH = '/audio-fixture'
SCOPE = 'http://127.0.0.1/*'


@contextmanager
def protected_test_audio():
    """Use a real native audio graph without sending sound to a host speaker."""
    daemon, control = shutil.which('pulseaudio'), shutil.which('pactl')
    if not daemon or not control:
        raise RuntimeError('Install pulseaudio and pactl for the reviewed Firefox audio control.')
    with TemporaryDirectory(prefix='omni-firefox-audio-') as path:
        cookie = Path(path) / 'auth'
        cookie.write_bytes(os.urandom(256))
        cookie.chmod(0o600)
        with socket.socket() as available:
            available.bind(('127.0.0.1', 0))
            port = available.getsockname()[1]
        server = f'tcp:127.0.0.1:{port}'
        daemon_env = {
            'HOME': path, 'XDG_RUNTIME_DIR': path, 'PATH': os.defpath,
        }
        with (Path(path) / 'pulse.log').open('w+') as log:
            process = Popen(
                [daemon, '-n', '--daemonize=no', '--exit-idle-time=-1',
                 '--log-target=stderr',
                 f'--load=module-native-protocol-tcp listen=127.0.0.1 port={port} auth-cookie={cookie}',
                 '--load=module-null-sink sink_name=omni_firefox_fixture'],
                env=daemon_env, stdin=DEVNULL, stdout=log, stderr=log,
            )
            try:
                with patch.dict(os.environ, {'PULSE_SERVER': server, 'PULSE_COOKIE': str(cookie)}):
                    until = monotonic() + 5
                    while process.poll() is None and monotonic() < until:
                        try:
                            sink = run_process([control, 'get-default-sink'], capture_output=True,
                                               text=True, timeout=1, check=False)
                            if sink.returncode == 0 and sink.stdout.strip() == 'omni_firefox_fixture':
                                break
                        except TimeoutExpired:
                            pass
                        sleep(0.05)
                    else:
                        raise RuntimeError('The authenticated loopback Firefox audio sink did not start.')
                    yield
            finally:
                if process.poll() is None:
                    process.terminate()
                    try:
                        process.wait(timeout=3)
                    except TimeoutExpired:
                        process.kill()
                        process.wait(timeout=3)


def tone():
    buffer = BytesIO()
    rate = 8000
    with wave.open(buffer, 'wb') as stream:
        stream.setparams((1, 2, rate, 0, 'NONE', 'not compressed'))
        second = array('h', (int(4500 * sin(2 * pi * 440 * sample / rate))
                              for sample in range(rate)))
        stream.writeframes(second.tobytes() * 55)
    return buffer.getvalue()


class Fixture(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path == '/tone.wav':
            data, kind = self.server.wave_bytes, 'audio/wav'
        elif self.path.split('?', 1)[0] == PATH:
            root = """document.querySelector('#audio-host').attachShadow({mode:'open'})""" if self.server.shadow else "document.body"
            data = f"""<!doctype html><title>{TITLE}</title>
            <template id="fixture"><h1 class="draft saved">{TITLE}</h1>
              <audio src="/tone.wav" controls preload="auto"></audio>
            </template>
            <div id="audio-host" class="fixture-host"></div><div id="closed-host"></div>
            <button id="play" onclick="window.fixtureAudio().play()">Play tone</button>
            <script>
              const surface = {root};
              surface.append(document.querySelector('#fixture').content.cloneNode(true));
              document.querySelector('#closed-host').attachShadow({{mode:'closed'}});
              window.fixtureAudio = () => surface.querySelector('audio');
              window.originalFixture = crypto.randomUUID();
            </script>""".encode()
            kind = 'text/html; charset=utf-8'
        else:
            self.send_error(404)
            return
        self.send_response(200)
        self.send_header('Content-Type', kind)
        self.send_header('Content-Length', str(len(data)))
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        try:
            self.wfile.write(data)
        except BrokenPipeError:
            pass

    def log_message(self, *_):
        pass


def run(driver, wait, navigate, grant, *, fallback=False):
    with ExitStack() as cleanup, ThreadingHTTPServer(('127.0.0.1', 0), Fixture) as server:
        server.wave_bytes = tone()
        server.shadow = not fallback and os.environ.get("E2_AUDIO_SHADOW") == "1"
        category = os.environ.get("E2_AUDIO_CATEGORY", "audio")
        assert category in ("audio", "podcast"), "Use only an allowed audio fixture kind"
        Thread(target=server.serve_forever, daemon=True).start()
        try:
            origin = f'http://127.0.0.1:{server.server_port}'
            if fallback:
                return observe_fallback(driver, wait, navigate, grant, origin, cleanup)
            return observe(driver, wait, navigate, grant, origin, cleanup, server.shadow, category)
        finally:
            server.shutdown()


def observe(driver, wait, navigate, grant, origin, cleanup, shadow, category):
    driver.switch_to.new_window('tab')
    player = driver.current_window_handle
    driver.get(origin + PATH)
    marker = driver.execute_script("return window.originalFixture")
    assert isinstance(marker, str)

    def play():
        driver.switch_to.window(player)
        wait.until(lambda d: d.execute_script("return window.fixtureAudio().readyState >= 3"))
        driver.find_element(By.ID, 'play').send_keys(Keys.ENTER)
        wait.until(lambda d: d.execute_script("return !window.fixtureAudio().paused"))
        driver.execute_script("window.dispatchEvent(new Event('scroll'))")

    def read_snapshot():
        result = json.loads(probe.evaluate("""
              Promise.all([
                browser.storage.local.get(['longform:v1','music-capture:v1','history','queue']),
                indexedDB.databases().then(dbs=>!dbs.some(d=>d.name==='omniscrobbler-ledger')
                  ? [0,0,0] : new Promise((result,fail)=>{
                    const open=indexedDB.open('omniscrobbler-ledger');
                    open.onerror=()=>fail(open.error);
                    open.onsuccess=()=>{
                      const db=open.result, tx=db.transaction(['events','queue','receipts']);
                      const counts=['events','queue','receipts'].map(x=>tx.objectStore(x).count());
                      tx.oncomplete=()=>{db.close();result(counts.map(x=>x.result));};
                      tx.onabort=()=>{db.close();fail(tx.error);};
                    };
                  })),
              ]).then(([props, ledger])=>JSON.stringify({
                rows:props['longform:v1']??[], music:props['music-capture:v1']??null,
                history:props.history??[], queue:props.queue??[], ledger,
              }));
            """))
        assert result and result['ledger'] == [0, 0, 0], result
        assert result['history'] == [] and result['queue'] == [] and not result['music'], result
        return result['rows']

    play()
    grant(SCOPE, allow=False)
    navigate('/options.html#sites')
    settings = driver.current_window_handle
    probe = MainRealm(driver, '#sites')
    cleanup.callback(probe.close)
    assert read_snapshot() == []
    grant(SCOPE, allow=True)
    assert read_snapshot() == []
    driver.switch_to.window(settings)
    summary = driver.find_element(By.XPATH,
        "//summary[normalize-space()='Custom video / reader connector wizard']")
    summary.send_keys(Keys.ENTER)
    wizard = summary.find_element(By.XPATH, '..')

    def field(label, value):
        entry = wizard.find_element(By.XPATH, f".//label[contains(normalize-space(.),'{label}')]//input")
        entry.send_keys(Keys.CONTROL, 'a')
        entry.send_keys(value)

    field('Site origin', origin)
    field('Page path pattern', PATH)
    field('Title CSS selector', 'h1')
    Select(wizard.find_element(By.TAG_NAME, 'select')).select_by_value(category)
    preview = wizard.find_element(By.XPATH, ".//button[normalize-space()='Preview on open tab']")
    save = wizard.find_element(By.XPATH, ".//button[normalize-space()='Save custom connector']")
    assert not save.is_enabled(), 'Audio rules must be previewed before the Save control can act'
    field('Video, audio or reading-content CSS selector', 'video')
    preview.send_keys(Keys.ENTER)
    wait.until(lambda _: 'Preview needs one title and a loaded HTML audio player' in wizard.text)
    assert not save.is_enabled(), 'A non-audio selector cannot authorize a rule'
    field('Video, audio or reading-content CSS selector', 'audio')
    if shadow:
        # Both missing authorization targets fail closed; do not search all shadow hosts
        # or fall back to a light-DOM decoy.
        field('Open shadow host CSS selector', '#closed-host')
        preview.send_keys(Keys.ENTER)
        wait.until(lambda _: 'Preview needs one title and a loaded HTML audio player' in wizard.text)
        assert not save.is_enabled()
        driver.switch_to.window(player)
        driver.execute_script('''
            const decoy=document.createElement('div');
            decoy.className='fixture-host'; decoy.id='ambiguous-host';
            document.body.append(decoy);
        ''')
        driver.switch_to.window(settings)
        field('Open shadow host CSS selector', '.fixture-host')
        preview.send_keys(Keys.ENTER)
        wait.until(lambda _: 'Preview needs one title and a loaded HTML audio player' in wizard.text)
        assert not save.is_enabled()
        driver.switch_to.window(player)
        driver.execute_script("document.querySelector('#ambiguous-host').remove()")
        driver.switch_to.window(settings)
        field('Open shadow host CSS selector', '#audio-host')
    preview.send_keys(Keys.ENTER)
    wait.until(lambda _: save.is_enabled() and TITLE in wizard.text)
    field('Title CSS selector', '.missing-review-title')
    assert not save.is_enabled(), 'Editing a previewed selector must invalidate approval'
    field('Title CSS selector', 'h1')
    preview.send_keys(Keys.ENTER)
    wait.until(lambda _: save.is_enabled())
    save.send_keys(Keys.ENTER)
    wait.until(lambda _: 'Local-only connector saved' in wizard.text)

    # Two real extension pages race one previously reviewed connector. The
    # old draft must survive, but the saved rule must not change until re-preview.
    wizard.find_element(By.XPATH, ".//button[normalize-space()='Edit connector']").click()
    field('Title CSS selector', 'h1.draft')
    preview.send_keys(Keys.ENTER)
    wait.until(lambda _: save.is_enabled())
    navigate('/options.html#sites')
    concurrent = driver.current_window_handle
    try:
        rival_summary = wait.until(lambda d: d.find_element(By.XPATH,
            "//summary[normalize-space()='Custom video / reader connector wizard']"))
        rival_summary.send_keys(Keys.ENTER)
        rival = rival_summary.find_element(By.XPATH, '..')
        wait.until(lambda _: rival.find_element(By.XPATH,
            ".//button[normalize-space()='Edit connector']")).click()
        rival_title = rival.find_element(By.XPATH, ".//label[contains(.,'Title CSS selector')]//input")
        rival_title.send_keys(Keys.CONTROL, 'a')
        rival_title.send_keys('h1.saved')
        rival.find_element(By.XPATH, ".//button[normalize-space()='Preview on open tab']").send_keys(Keys.ENTER)
        rival_save = rival.find_element(By.XPATH, ".//button[normalize-space()='Save custom connector']")
        wait.until(lambda _: rival_save.is_enabled())
        rival_save.send_keys(Keys.ENTER)
        wait.until(lambda _: 'Local-only connector saved (version 2)' in rival.text)
    finally:
        driver.switch_to.window(concurrent)
        driver.close()
        driver.switch_to.window(settings)

    # WebDriver tab switch completes before Gecko necessarily restores document
    # focus. Keep a real keyboard Save, but first prove its destination is ready.
    wait.until(lambda d: d.execute_script("return document.hasFocus()"))
    save = wizard.find_element(By.XPATH, ".//button[normalize-space()='Save custom connector']")
    wait.until(lambda _: save.is_enabled())
    save.send_keys(Keys.ENTER)
    try:
        wait.until(lambda _: 'Connector changed in another tab' in wizard.text)
    except TimeoutException as error:
        failure = driver.execute_script('return {focused:document.hasFocus(), disabled:arguments[0].disabled}', save)
        failure['savedVersionTwoShown'] = 'version 2' in wizard.text
        failure['savedVersionThreeShown'] = 'version 3' in wizard.text
        failure['lostPreviewMessage'] = 'Preview on open tab' in wizard.text
        error.add_note(str(failure))
        raise
    assert not save.is_enabled(), 'A conflict must invalidate the old preview'
    assert wizard.find_element(By.XPATH, ".//label[contains(.,'Title CSS selector')]//input").get_attribute('value') == 'h1.draft'
    assert 'h1.saved' in wizard.text
    preview.send_keys(Keys.ENTER)
    wait.until(lambda _: save.is_enabled())
    save.send_keys(Keys.ENTER)
    wait.until(lambda _: 'Local-only connector saved (version 3)' in wizard.text)
    assert read_snapshot() == [], 'Editing a connector must not create any observation or delivery'
    play()
    assert driver.execute_script("return window.originalFixture") == marker
    # Keep foreground until several native content heartbeats can be credited.
    try:
        rows = wait.until(lambda _: (items if (items := read_snapshot()) and items[0]['position'] > 0 else False))
    except TimeoutException as error:
        error.add_note(str(driver.execute_script("""
          const player=window.fixtureAudio();return {
            focused:document.hasFocus(),seconds:player.currentTime,
            ready:player.readyState,paused:player.paused,eme:player.mediaKeys!==null
          };
        """)))
        error.add_note(str(probe.evaluate("""
          Promise.all([
            browser.tabs.query({url:'http://127.0.0.1/*'}),
            browser.storage.local.get('custom-video:v1')
          ]).then(([tabs, settings])=>JSON.stringify({
            live:tabs.filter(t=>t.active).map(t=>({audible:t.audible,muted:t.mutedInfo?.muted})),
            kind:settings['custom-video:v1']?.[0]?.kind
          }));
        """)))
        raise
    assert len(rows) == 1 and rows[0]['category'] == category and rows[0]['url'] == origin + PATH, rows
    assert rows[0]['title'] == TITLE and rows[0]['position'] > 0, rows

    same_document_query_denied = False
    same_document_resume_single = False
    same_document_omitted_gap = False
    if os.environ.get("E2_AUDIO_LIVE_ROUTE") == "1":
        # Emulate an in-place SPA transition without stopping the real player.
        excluded_start = driver.execute_script("""
          history.pushState(null, '', '?token=synthetic-no-capture');
          return window.fixtureAudio().currentTime;
        """)
        assert driver.execute_script("return window.originalFixture") == marker
        excluded = read_snapshot()
        wait.until(lambda d: d.execute_script("""
          return (
            location.search === '?token=synthetic-no-capture' &&
            !window.fixtureAudio().paused &&
            window.fixtureAudio().currentTime > arguments[0] + 5
          );
        """, excluded_start))
        assert read_snapshot() == excluded, 'Unapproved same-document query changed Journal'
        same_document_query_denied = True
        excluded_middle = (excluded_start + driver.execute_script(
            "return window.fixtureAudio().currentTime"
        )) / 2

        driver.execute_script("history.back()")
        wait.until(lambda d: d.execute_script("return location.search === ''"))
        assert driver.execute_script("return window.originalFixture") == marker
        resumed = wait.until(lambda _: (
            fresh if (fresh := read_snapshot()) and fresh[0]['position'] > excluded[0]['position'] else False
        ))
        assert len(resumed) == 1 and resumed[0]['id'] == rows[0]['id'], resumed
        assert not any(start <= excluded_middle <= end for start, end in resumed[0]['intervals']), (
            'Playback outside the approved exact page was credited on return'
        )
        same_document_resume_single = True
        same_document_omitted_gap = True

    driver.get(origin + PATH + '?token=synthetic-no-capture')
    play()
    wait.until(lambda d: d.execute_script("return window.fixtureAudio().currentTime > 3"))
    assert [r['id'] for r in read_snapshot()] == [rows[0]['id']]

    driver.switch_to.window(settings)
    driver.find_element(By.XPATH, "//button[starts-with(normalize-space(),'Manage tracked sites')]").click()
    driver.find_element(By.XPATH, f"//button[@aria-label='Revoke {SCOPE}']").click()
    wait.until(lambda d: d.execute_async_script("""
        const [pattern,done]=arguments;
        browser.permissions.contains({origins:[pattern]}).then(value=>done(!value));
    """, SCOPE))
    driver.switch_to.window(player)
    retained = read_snapshot()
    driver.get(origin + PATH)
    play()
    wait.until(lambda d: d.execute_script("return window.fixtureAudio().currentTime > 3"))
    assert read_snapshot() == retained
    navigate('/options.html#journal')
    journal = wait.until(lambda d: next(iter(d.find_elements(
        By.XPATH, "//summary[starts-with(normalize-space(),'Audio, podcasts')]")), False))
    journal.send_keys(Keys.ENTER)
    wait.until(lambda _: TITLE + ' · ' + category in journal.find_element(By.XPATH, '..').text)
    return {"nativeDenyThenAllow": True, "explicitAudioWizard": True, "sameDocumentAfterSave": True,
            "observedLocalAudioRows": 1, "queryDenied": True, "nativeRevoke": True,
            "concurrentEditPreserved": True, "staleDraftRetained": True, "freshPreviewRetry": True,
            "invalidPlayerBlocksSave": True, "stalePreviewBlocksSave": True,
            "ordinaryHistoryRows": 0, "musicDeliveryRows": 0,
            "sameDocumentQueryDenied": same_document_query_denied,
            "sameDocumentResumeSingle": same_document_resume_single,
            "sameDocumentOmittedGap": same_document_omitted_gap,
            "journalCategory": category, "explicitOpenShadowRoot": shadow, "closedAndAmbiguousHostRejected": shadow}


def observe_fallback(driver, wait, navigate, grant, origin, cleanup):
    driver.switch_to.new_window('tab')
    player = driver.current_window_handle
    driver.get(origin + PATH)
    marker = driver.execute_script("return window.originalFixture")

    def play():
        driver.switch_to.window(player)
        wait.until(lambda d: d.execute_script("return window.fixtureAudio().readyState >= 3"))
        driver.find_element(By.ID, 'play').send_keys(Keys.ENTER)
        wait.until(lambda d: d.execute_script("return !window.fixtureAudio().paused"))
        driver.execute_script("window.dispatchEvent(new Event('scroll'))")

    def advance(seconds):
        start = driver.execute_script("return window.fixtureAudio().currentTime")
        wait.until(lambda d: d.execute_script(
            "return !window.fixtureAudio().paused && window.fixtureAudio().currentTime > arguments[0]",
            start + seconds))
        driver.execute_script("window.dispatchEvent(new Event('scroll'))")

    def snapshot():
        result = json.loads(probe.evaluate("""
            Promise.all([
                browser.storage.local.get(['longform:v1','music-capture:v1','history','queue','custom-video:v1']),
                indexedDB.databases().then(dbs => !dbs.some(d => d.name === 'omniscrobbler-ledger')
                    ? [0,0,0] : new Promise((resolve, reject) => {
                        const request = indexedDB.open('omniscrobbler-ledger');
                        request.onerror = () => reject(request.error);
                        request.onsuccess = () => {
                            const db = request.result;
                            const tx = db.transaction(['events','queue','receipts']);
                            const counts = ['events','queue','receipts'].map(name => tx.objectStore(name).count());
                            tx.oncomplete = () => { db.close(); resolve(counts.map(c => c.result)); };
                            tx.onabort = () => { db.close(); reject(tx.error); };
                        };
                    })),
            ]).then(([storage, ledger]) => JSON.stringify({
                rows: storage['longform:v1'] ?? [], rules: storage['custom-video:v1'] ?? [],
                music: storage['music-capture:v1'] ?? null, history: storage.history ?? [],
                queue: storage.queue ?? [], ledger,
            }));
        """))
        assert result['ledger'] == [0, 0, 0] and result['history'] == [] and result['queue'] == []
        assert not result['music']
        return result

    grant(SCOPE, allow=False)
    navigate('/options.html#sites')
    settings = driver.current_window_handle
    probe = MainRealm(driver, '#sites')
    cleanup.callback(probe.close)
    assert snapshot()['rows'] == []
    grant(SCOPE, allow=True)
    play()
    advance(2)
    assert snapshot()['rows'] == [] and snapshot()['rules'] == []
    driver.execute_script("window.fixtureAudio().pause();window.fixtureAudio().currentTime=0")
    driver.switch_to.window(settings)
    summary = driver.find_element(By.XPATH,
        "//summary[normalize-space()='Custom video / reader connector wizard']")
    summary.send_keys(Keys.ENTER)
    wizard = summary.find_element(By.XPATH, '..')

    def button(label):
        return wizard.find_element(By.XPATH, f".//button[normalize-space()='{label}']")

    def field(label, value):
        node = wizard.find_element(By.XPATH, f".//label[contains(normalize-space(.),'{label}')]//input")
        node.send_keys(Keys.CONTROL, 'a')
        node.send_keys(value)

    def choose(kind):
        Select(wizard.find_element(By.TAG_NAME, 'select')).select_by_value(kind)

    field('Site origin', origin)
    field('Page path pattern', PATH)
    choose('audio')
    field('Video, audio or reading-content CSS selector', 'audio')
    button('Preview on open tab').send_keys(Keys.ENTER)
    wait.until(lambda _: button('Save custom connector').is_enabled())
    button('Save custom connector').send_keys(Keys.ENTER)
    wait.until(lambda _: 'Local-only connector saved' in wizard.text)

    choose('audio-fallback')
    button('Preview on open tab').send_keys(Keys.ENTER)
    wait.until(lambda _: 'does not replace your existing custom connector' in wizard.text)
    assert not button('Save custom connector').is_enabled()
    assert snapshot()['rules'][0]['kind'] == 'audio'
    button('Remove connector').send_keys(Keys.ENTER)
    wait.until(lambda _: 'Connector removed' in wizard.text)

    driver.switch_to.window(player)
    driver.execute_script("document.body.append(Object.assign(document.createElement('audio'),{id:'decoy'}))")
    driver.switch_to.window(settings)
    button('Preview on open tab').send_keys(Keys.ENTER)
    wait.until(lambda _: 'Audio fallback needs one heading' in wizard.text)
    assert not button('Save custom connector').is_enabled()
    driver.switch_to.window(player)
    driver.execute_script("document.querySelector('#decoy').remove()")
    driver.switch_to.window(settings)
    button('Preview on open tab').send_keys(Keys.ENTER)
    wait.until(lambda _: button('Save custom connector').is_enabled() and 'Page title:' in wizard.text)
    button('Save custom connector').send_keys(Keys.ENTER)
    wait.until(lambda _: 'Local-only connector saved' in wizard.text)
    assert snapshot()['rules'][0]['kind'] == 'audio-fallback'

    driver.switch_to.window(player)
    driver.execute_script('''
        const reader=document.createElement('div');
        reader.id='built-in-reader-claim';
        for (let i=0; i<3; i++) reader.append(document.createElement('p'));
        document.body.append(reader);
    ''')
    play()
    advance(2)
    assert snapshot()['rows'] == [], 'Fallback must not outrank the built-in reading connector'
    driver.execute_script("document.querySelector('#built-in-reader-claim').remove()")
    advance(1)
    try:
        rows = wait.until(lambda _: (r if (r := snapshot()['rows']) and r[0]['position'] > 0 else False))
    except TimeoutException as error:
        error.add_note(str(driver.execute_script("""
            const audio=window.fixtureAudio();return {
                visible:audio.checkVisibility({contentVisibilityAuto:true,opacityProperty:true,visibilityProperty:true}),
                controls:audio.controls, paused:audio.paused, focused:document.hasFocus(),
                singlePlayer:document.querySelectorAll('audio,video').length===1,
                seconds:audio.currentTime, ready:audio.readyState, nativeSource:audio.srcObject===null,
            };
        """)))
        raise
    assert len(rows) == 1 and rows[0]['title'] == TITLE and rows[0]['category'] == 'audio'
    assert rows[0]['url'] == origin + PATH
    assert driver.execute_script("return window.originalFixture") == marker
    driver.execute_script("history.pushState(null, '', '?synthetic=excluded')")
    excluded = snapshot()['rows']
    advance(3)
    assert snapshot()['rows'] == excluded

    driver.switch_to.window(settings)
    driver.find_element(By.XPATH, "//button[starts-with(normalize-space(),'Manage tracked sites')]").click()
    driver.find_element(By.XPATH, f"//button[@aria-label='Revoke {SCOPE}']").click()
    wait.until(lambda d: d.execute_async_script("""
        const [pattern,done]=arguments;
        browser.permissions.contains({origins:[pattern]}).then(value=>done(!value));
    """, SCOPE) and snapshot()['rules'] == [])

    driver.switch_to.window(player)
    driver.get(origin + PATH)
    play()
    advance(2)
    assert snapshot()['rows'] == excluded
    grant(SCOPE, allow=True)
    assert snapshot()['rules'] == []
    driver.switch_to.window(player)
    advance(2)
    assert snapshot()['rows'] == excluded, 'Regrant must not restore fallback consent'
    navigate('/options.html#journal')
    journal = wait.until(lambda d: next(iter(d.find_elements(
        By.XPATH, "//summary[starts-with(normalize-space(),'Audio, podcasts')]")), False))
    journal.send_keys(Keys.ENTER)
    wait.until(lambda _: TITLE + ' · audio' in journal.find_element(By.XPATH, '..').text)
    return {"nativeDenyThenAllow": True, "absentBeforeFallbackOptIn": True,
            "existingCustomRuleNotOverridden": True, "builtInConnectorNotOverridden": True,
            "ambiguousPreviewDenied": True,
            "exactPageFallbackReviewedAndSaved": True, "sameOpenDocumentCaptured": True,
            "pausedOnUnapprovedQuery": True, "observedLocalAudioRows": 1,
            "nativeRevokeErasedFallbackRule": True, "regrantDidNotAuthorizeFallback": True,
            "ordinaryHistoryRows": 0, "musicDeliveryRows": 0}
