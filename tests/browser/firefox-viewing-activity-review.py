"""Exact Firefox ZIP: import plain viewing rows without reviving or deleting unseen activity."""
import csv
import json
import os
import tempfile
from pathlib import Path

from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service
from selenium.webdriver.support import expected_conditions as EC
from selenium.webdriver.support.ui import WebDriverWait

from firefox_package_proof import ADDON_ID, verify_archive, verify_served_package

ARCHIVE = Path(os.environ['E2_FIREFOX_RELEASE_ARCHIVE']).resolve(strict=True)
STAMP = json.loads(Path(os.environ['E2_BUILD_STAMP']).read_text())
PACKAGE = verify_archive(ARCHIVE, STAMP, os.environ['E2_RELEASE_SOURCE_SHA'])
SOURCES = {
    'netflix': ('Import Netflix viewing activity', 'Clear imported activity…', 'Clear imported activity'),
    'prime-video': ('Import Prime Video', 'Clear imported Prime Video activity…', 'Clear imported Prime Video activity'),
    'youtube': ('Import YouTube viewing activity', 'Clear YouTube activity…', None),
}
TITLES = ['Cleared viewing fixture', 'Unreviewed viewing fixture', 'Newer same-count record']
STALE = 'Viewing activity changed since this review. No rows changed. Review again.'


def prepare_files(root, key):
    ext = 'json' if key == 'youtube' else 'csv'
    files = []
    for i, rows in enumerate(([0], [0, 1], [2])):
        path = root / f'{key}-{i}.{ext}'
        if key == 'youtube':
            path.write_text(json.dumps([{'header': 'YouTube', 'title': 'Watched ' + TITLES[j],
                'titleUrl': 'https://www.youtube.com/watch?v=' + 'a' * 10 + str(j),
                'time': f'2026-12-0{j + 1}T10:00:00Z'} for j in rows]), encoding='utf-8')
        else:
            with path.open('w', encoding='utf-8', newline='') as fd:
                writer = csv.writer(fd)
                if key == 'netflix':
                    writer.writerow(['Title', 'Date'])
                    writer.writerows((TITLES[j], f'12/0{j + 1}/2026') for j in rows)
                else:
                    writer.writerow(['Date Watched', 'Type', 'Title', 'Episode Title', 'Global Title Identifier',
                        'Episode Global Title Identifier', 'Path', 'Episode Path', 'Image URL'])
                    writer.writerows((f'2026-12-0{j + 1} 10:00:00.000', 'Movie', TITLES[j], '',
                        f'fixture-id-{j}', '', '', '', '') for j in rows)
        files.append(path)
    return files


def ui(driver, path):
    return WebDriverWait(driver, 15).until(lambda d: next((e for e in d.find_elements(By.XPATH, path)
        if e.is_displayed() and e.is_enabled()), False))


def section(key):
    return '//details[summary[normalize-space()=' + json.dumps(SOURCES[key][0], ensure_ascii=False) + ']]'


def open_history(driver, key):
    old = set(driver.window_handles)
    driver.set_context('chrome')
    try:
        target = driver.execute_script("""
          const {ExtensionParent}=ChromeUtils.importESModule('resource://gre/modules/ExtensionParent.sys.mjs');
          const addon=ExtensionParent.GlobalManager.getExtension(arguments[0]);
          if(!addon?.temporarilyInstalled)throw new Error('Disposable installation required');
          const url=new URL('options.html#history',addon.baseURI.spec).href;
          gBrowser.selectedTab=gBrowser.addTab(url,{triggeringPrincipal:Services.scriptSecurityManager.getSystemPrincipal()});
          return url;
        """, ADDON_ID)
    finally:
        driver.set_context('content')
    wait = WebDriverWait(driver, 15)
    driver.switch_to.window(wait.until(lambda d: next(iter(set(d.window_handles) - old), False)))
    wait.until(lambda d: d.current_url == target)
    ui(driver, section(key) + '/summary').send_keys(Keys.ENTER)
    return driver.current_window_handle


def click(driver, key, name):
    ui(driver, section(key) + '//button[normalize-space()=' + json.dumps(name, ensure_ascii=False) + ']').send_keys(Keys.ENTER)


def text(driver, key, needle):
    WebDriverWait(driver, 15).until(lambda d: needle in d.find_element(By.XPATH, section(key)).text)


def file(driver, key, path, expected):
    ui(driver, section(key) + "//input[@type='file']").send_keys(str(path))
    text(driver, key, f'{expected} new')


def begin_clear(driver, key):
    if SOURCES[key][2]:
        click(driver, key, SOURCES[key][1])


def finish_clear(driver, key):
    click(driver, key, SOURCES[key][2] or SOURCES[key][1])
    if not SOURCES[key][2]:
        WebDriverWait(driver, 15).until(EC.alert_is_present()).accept()


def titles(driver, key):
    return driver.execute_async_script("""
      const key=arguments[0],done=arguments[arguments.length-1];
      browser.storage.local.get(key).then(v=>done((v[key]??[]).map(row=>row.title).sort()),()=>done(null));
    """, 'imports:' + key)


def unchanged_history(driver):
    return driver.execute_async_script("""
      const done=arguments[arguments.length-1];
      (async()=>{
        const granted=await browser.permissions.getAll();
        if (!(await indexedDB.databases()).some(x=>x.name==='omniscrobbler-ledger')) return null;
        const db=await new Promise((ok,bad)=>{const r=indexedDB.open('omniscrobbler-ledger');r.onsuccess=()=>ok(r.result);r.onerror=()=>bad(r.error);});
        try {
          return await new Promise((ok,bad)=>{
            const tx=db.transaction(['events','queue','receipts','sessions']);
            const counts=['events','queue','receipts','sessions'].map(key=>tx.objectStore(key).count());
            tx.oncomplete=()=>ok([granted.origins.length,...counts.map(r=>r.result)]);
            tx.onabort=()=>bad(tx.error);
          });
        } finally {db.close();}
      })().then(done,()=>done(null));
    """)


opts = Options()
opts.binary_location = os.environ['FIREFOX_BINARY']
opts.add_argument('-headless')
opts.set_capability('unhandledPromptBehavior', 'ignore')
opts.set_preference('network.proxy.type', 1)
opts.set_preference('network.proxy.no_proxies_on', '')
for scheme in ('http', 'ssl'):
    opts.set_preference(f'network.proxy.{scheme}', '127.0.0.1')
    opts.set_preference(f'network.proxy.{scheme}_port', 1)

with tempfile.TemporaryDirectory(prefix='omni-viewing-review-') as folder, webdriver.Firefox(
    options=opts, service=Service(os.environ['GECKODRIVER'], service_args=['--allow-system-access']),
) as d:
    root = Path(folder)
    version = d.capabilities['browserVersion']
    assert version == os.environ['E2_EXPECTED_FIREFOX_VERSION']
    assert d.install_addon(str(ARCHIVE), temporary=True) == ADDON_ID
    passed = []
    for key in SOURCES:
        old, combined, newer = prepare_files(root, key)
        a = open_history(d, key)
        verify_served_package(d, STAMP['files'])
        WebDriverWait(d,15).until(lambda _: unchanged_history(d) == [0,0,0,0,0])
        assert titles(d, key) == []
        file(d, key, old, 1)
        assert titles(d, key) == []
        click(d, key, 'Import locally')
        text(d, key, '1 new activity rows imported locally.')
        assert titles(d, key) == [TITLES[0]]
        file(d, key, combined, 1)
        b = open_history(d, key)
        begin_clear(d, key)
        finish_clear(d, key)
        WebDriverWait(d, 15).until(lambda _: titles(d, key) == [])
        d.switch_to.window(a)
        click(d, key, 'Import locally')
        text(d, key, STALE)
        assert titles(d, key) == [], 'A stale file preview restored deliberately cleared rows'

        # A fresh explicit review can still import. Preserve B's unseen replacement even
        # when the total size of the collection is still exactly one row.
        file(d, key, old, 1)
        click(d, key, 'Import locally')
        text(d, key, '1 new activity rows imported locally.')
        begin_clear(d, key)
        c = open_history(d, key)
        begin_clear(d, key)
        finish_clear(d, key)
        WebDriverWait(d, 15).until(lambda _: titles(d, key) == [])
        file(d, key, newer, 1)
        click(d, key, 'Import locally')
        text(d, key, '1 new activity rows imported locally.')
        assert titles(d, key) == [TITLES[2]]
        d.switch_to.window(a)
        finish_clear(d, key)
        text(d, key, STALE)
        assert titles(d, key) == [TITLES[2]], 'A stale clear deleted an unseen replacement'
        text(d, key, TITLES[2])
        begin_clear(d, key)
        finish_clear(d, key)
        WebDriverWait(d, 15).until(lambda _: titles(d, key) == [])
        assert unchanged_history(d) == [0,0,0,0,0]
        passed.append(key)
        for handle in (c, b, a):
            d.switch_to.window(handle)
            d.close()
    assert verify_archive(ARCHIVE, STAMP, PACKAGE['sha']) == PACKAGE
    report = {'schema': 1, 'scope': 'exact-firefox-zip-viewing-activity-review', 'status': 'PASS',
        **PACKAGE, 'browserVersion': version, 'syntheticLocalSources': passed,
        'nativeStorageAcceptsPlainRows': True, 'staleImportRejected': True,
        'sameCountStaleClearRejected': True, 'freshImportAndClearAllowed': True,
        'verifiedHistoryRows': 0, 'hostGrants': 0, 'queueRows': 0, 'deliveryReceipts': 0}
    with Path(os.environ['E2_FIREFOX_RELEASE_REPORT']).open('x') as out:
        json.dump(report, out, indent=2)
        out.write('\n')
    print('PASS exact Firefox ZIP: all three viewing imports persist, stale file/clear are rejected, fresh action works, no provider work', flush=True)
