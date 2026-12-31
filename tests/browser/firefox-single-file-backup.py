"""Real exact-ZIP Firefox backup-file confirmation, conflict, dedup and privacy acceptance."""
import json
import os
import shutil
import tempfile
from pathlib import Path

from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service
from selenium.webdriver.support.ui import WebDriverWait

from firefox_package_proof import ADDON_ID, verify_archive, verify_served_package

ARCHIVE = Path(os.environ['E2_FIREFOX_RELEASE_ARCHIVE']).resolve(strict=True)
STAMP = json.loads(Path(os.environ['E2_BUILD_STAMP']).read_text())
PACKAGE = verify_archive(ARCHIVE, STAMP, os.environ['E2_RELEASE_SOURCE_SHA'])
DRIVER = os.environ.get('GECKODRIVER') or shutil.which('geckodriver')
SECTION = "//h2[normalize-space()='Backup']/ancestor::section[1]"


def open_tab(driver, route):
    known = set(driver.window_handles)
    driver.set_context('chrome')
    try:
        url = driver.execute_script("""
          const {ExtensionParent}=ChromeUtils.importESModule('resource://gre/modules/ExtensionParent.sys.mjs');
          const extension=ExtensionParent.GlobalManager.getExtension(arguments[0]);
          const url=new URL('options.html'+arguments[1],extension.baseURI.spec).href;
          gBrowser.selectedTab=gBrowser.addTab(url,{
            triggeringPrincipal:Services.scriptSecurityManager.getSystemPrincipal(),
          });
          return url;
        """, ADDON_ID, route)
    finally:
        driver.set_context('content')
    driver.switch_to.window(WebDriverWait(driver, 15).until(
        lambda d: next(iter(set(d.window_handles) - known), False)))
    WebDriverWait(driver, 15).until(lambda d: d.current_url == url)
    return driver.current_window_handle


def use_button(driver, title):
    button = WebDriverWait(driver, 15).until(lambda d: next((element for element in d.find_elements(
        By.XPATH, SECTION + '//button[normalize-space()=' + json.dumps(title) + ']')
        if element.is_enabled() and element.is_displayed()), False))
    button.send_keys(Keys.ENTER)


def select_file(driver, file):
    WebDriverWait(driver, 15).until(lambda d: d.find_element(
        By.XPATH, SECTION + "//label[contains(@class,'import')]//input[@type='file']")).send_keys(str(file))


def wait_text(driver, *values):
    return WebDriverWait(driver, 15).until(lambda d: next((s for s in values
        if s in d.find_element(By.XPATH, SECTION).text), False))


def readback(driver):
    state = driver.execute_async_script("""
      const done=arguments[arguments.length-1];
      (async()=>{
        if (!(await indexedDB.databases()).some(x=>x.name==='omniscrobbler-ledger')) return null;
        const db=await new Promise((ok,bad)=>{const r=indexedDB.open('omniscrobbler-ledger');r.onsuccess=()=>ok(r.result);r.onerror=()=>bad(r.error);});
        try {
          const [grants, storage]=await Promise.all([browser.permissions.getAll(),browser.storage.local.get(null)]);
          return await new Promise((ok,bad)=>{
            const t=db.transaction(['events','sessions','queue','receipts','meta']);
            const events=t.objectStore('events').getAll(), pending=t.objectStore('queue').count(),
              receipts=t.objectStore('receipts').count(), sessions=t.objectStore('sessions').count(),
              ready=t.objectStore('meta').get('migrationVersion');
            t.oncomplete=()=>ok(ready.result?.value===1?{
              events:events.result,pending:pending.result,receipts:receipts.result,sessions:sessions.result,
              grants:grants.origins,secretRestored:JSON.stringify(storage).includes('legacy-client-secret-fixture'),
            }:null);
            t.onabort=()=>bad(t.error);
          });
        } finally {db.close();}
      })().then(done,()=>done({failed:true}));
    """)
    assert not state or not state.get('failed'), 'Could not read actual browser ledger'
    return state


def fixture(i, title):
    at = 1735689600000
    return {'id':i,'createdAt':at,'status':'queued','attempts':3,'delivered':{},'destinationIds':['trakt'],
        'state': {'connectorId':'generic-video','kind':'movie','rawTitle':title,'progress':1,'paused':False,
        'url':'https://legacy.example.test/watch?token=legacy-client-secret-fixture','capturedAt':at}}


def file(path, rows, version):
    path.write_text(json.dumps({'version':version,'exportedAt':1735689601000,'store':{
        'history':rows,'backends:trakt':{'token':'legacy-client-secret-fixture'},
        'settings':{'internal':'legacy-client-secret-fixture'},
    }}))
    return path


with tempfile.TemporaryDirectory(prefix='omni-backup-file-') as folder:
    root = Path(folder)
    profile = root / 'firefox-profile'
    profile.mkdir()
    old = file(root / 'old-v1.json', [fixture('legacy-a','Imported A'),fixture('legacy-b','Imported B')], 1)
    concurrent = file(root / 'other-v2.json', [fixture('legacy-b','Keep the newer local title')], 2)
    broken = root / 'invalid.json'
    broken.write_text('{invalid')
    options = Options()
    options.binary_location = os.environ['FIREFOX_BINARY']
    options.add_argument('-headless')
    options.add_argument('-profile')
    options.add_argument(str(profile))
    options.set_preference('network.proxy.type', 1)
    for scheme in ('http', 'ssl'):
        options.set_preference(f'network.proxy.{scheme}', '127.0.0.1')
        options.set_preference(f'network.proxy.{scheme}_port', 1)
    options.set_preference('network.proxy.no_proxies_on', '')
    with webdriver.Firefox(options=options, service=Service(executable_path=DRIVER, service_args=['--allow-system-access'])) as d:
        assert Path(d.capabilities['moz:profile']).resolve()==profile
        browser_version = d.capabilities['browserVersion']
        assert browser_version==os.environ['E2_EXPECTED_FIREFOX_VERSION']
        d.set_script_timeout(10)
        assert d.install_addon(str(ARCHIVE), temporary=True)==ADDON_ID
        first = open_tab(d, '#preferences')
        verify_served_package(d, STAMP['files'])
        # Initial History visit awaits migration; preferences itself need not initialize the ledger.
        open_tab(d, '#history')
        initial = WebDriverWait(d,15).until(readback)
        assert initial=={'events':[],'pending':0,'receipts':0,'sessions':0,'grants':[],'secretRestored':False}
        d.switch_to.window(first)
        select_file(d, old)
        wait_text(d, 'Nothing has been restored.', 'Added 2 entries.')
        assert readback(d)==initial, 'Selecting a single backup file immediately changed persistent History before consent'
        wait_text(d, '2 new; 0 already present.')
        use_button(d, 'Discard file preview')
        wait_text(d, 'File preview discarded. History did not change.')
        assert readback(d)==initial
        select_file(d, old)
        wait_text(d, '2 new; 0 already present.')
        second = open_tab(d, '#preferences')
        select_file(d, concurrent)
        wait_text(d, '1 new; 0 already present.')
        use_button(d, 'Restore reviewed file')
        wait_text(d, 'Restored 1 entry locally.')
        changed = readback(d)
        assert len(changed['events'])==1 and changed['events'][0]['state']['rawTitle']=='Keep the newer local title'
        d.switch_to.window(first)
        use_button(d, 'Restore reviewed file')
        wait_text(d, 'History changed since the file preview. Nothing was restored.')
        assert readback(d)==changed, 'Stale preview partially committed'
        select_file(d, broken)
        wait_text(d, 'Malformed backup JSON.')
        assert readback(d)==changed
        select_file(d, old)
        wait_text(d, '1 new; 1 already present.')
        use_button(d, 'Restore reviewed file')
        wait_text(d, 'Restored 1 entry locally.')
        d.switch_to.window(second)
        d.refresh()
        select_file(d, old)
        wait_text(d, '0 new; 2 already present.')
        assert not d.find_elements(By.XPATH, SECTION + "//button[normalize-space()='Restore reviewed file']")
        d.refresh()
        state = readback(d)
        assert {row['id']:row['state']['rawTitle'] for row in state['events']}=={
            'legacy-a':'Imported A','legacy-b':'Keep the newer local title'}
        assert all(row['status']=='pending' and not row.get('destinationIds') and
            row['state']['url']=='https://legacy.example.test/watch' for row in state['events'])
        assert {k:v for k,v in state.items() if k!='events'}=={k:v for k,v in initial.items() if k!='events'}
        verify_served_package(d, STAMP['files'])
        assert verify_archive(ARCHIVE, STAMP, PACKAGE['sha'])==PACKAGE
        receipt={'schema':1,'scope':'exact-firefox-zip-single-file-restore-review','status':'PASS',
            **PACKAGE,'browserVersion':browser_version,'selectionBeforeConfirm':True,'cancelPreserved':True,
            'staleAtomicRejection':True,'malformedPreserved':True,'duplicatesPreserved':True,
            'legacyV1AndV2':True,'inertLocalRows':2,'sessions':0,'queueRows':0,'deliveryReceipts':0,
            'hostGrants':0,'credentialsRestored':False,'payloadType':'synthetic-portable-backup-files'}
        with Path(os.environ['E2_FIREFOX_RELEASE_REPORT']).open('x') as out:
            json.dump(receipt,out,indent=2)
            out.write('\n')
        print('PASS exact Firefox ZIP: review/cancel, stale cross-tab batch rejected atomically, clean retry, preserved duplicates, no provider work',flush=True)
