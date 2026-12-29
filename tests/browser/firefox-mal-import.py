"""Exact Firefox ZIP: local provider-shaped MAL XML/gzip review and safe rollback."""
import gzip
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
from selenium.webdriver.support.ui import Select, WebDriverWait

from firefox_package_proof import ADDON_ID, verify_archive, verify_served_package

ARCHIVE = Path(os.environ['E2_FIREFOX_RELEASE_ARCHIVE']).resolve(strict=True)
STAMP = json.loads(Path(os.environ['E2_BUILD_STAMP']).read_text())
PACKAGE = verify_archive(ARCHIVE, STAMP, os.environ['E2_RELEASE_SOURCE_SHA'])
ANIME = 'Fixture series'
MANGA = 'Fixture book & sequel'
EXTRA = 'Clean rollback fixture'
SYNTHETIC_NAME = 'sample-export-account-never-stored'
TRACKER = "//details[summary[normalize-space()='Import MyAnimeList XML export']]"


def anime(title, identifier):
    return f'''<anime><series_animedb_id>{identifier}</series_animedb_id>
      <series_title><![CDATA[{title}]]></series_title><series_episodes>12</series_episodes>
      <my_watched_episodes>3</my_watched_episodes><my_status>Watching</my_status></anime>'''


MIXED = f'''<?xml version="1.0" encoding="UTF-8"?>
  <myanimelist><myinfo><user_name>{SYNTHETIC_NAME}</user_name></myinfo>{anime(ANIME, 830)}
  <manga><manga_mangadb_id>1940041</manga_mangadb_id><manga_title><![CDATA[{MANGA}]]></manga_title>
  <manga_chapters>0</manga_chapters><my_read_chapters>12</my_read_chapters>
  <my_status>On-Hold</my_status></manga></myanimelist>'''


def open_journal(driver):
    before = set(driver.window_handles)
    driver.set_context('chrome')
    try:
        url = driver.execute_script("""
          const {ExtensionParent}=ChromeUtils.importESModule('resource://gre/modules/ExtensionParent.sys.mjs');
          const addon=ExtensionParent.GlobalManager.getExtension(arguments[0]);
          if(!addon?.temporarilyInstalled)throw new Error('Disposable installation required');
          const url=new URL('options.html#journal',addon.baseURI.spec).href;
          gBrowser.selectedTab=gBrowser.addTab(url,{triggeringPrincipal:Services.scriptSecurityManager.getSystemPrincipal()});
          return url;
        """, ADDON_ID)
    finally:
        driver.set_context('content')
    wait = WebDriverWait(driver, 15)
    driver.switch_to.window(wait.until(lambda d: next(iter(set(d.window_handles) - before), False)))
    wait.until(lambda d: d.current_url == url)
    return driver.current_window_handle


def ui(driver, xpath):
    return WebDriverWait(driver, 15).until(lambda d: next((e for e in d.find_elements(By.XPATH, xpath)
        if e.is_displayed() and e.is_enabled()), False))


def say(driver, text):
    WebDriverWait(driver, 15).until(lambda d: text in d.find_element(By.TAG_NAME, 'body').text)


def button(driver, title):
    return ui(driver, '//button[normalize-space()=' + json.dumps(title) + ']')


def confirm(driver, title):
    button(driver, title).send_keys(Keys.ENTER)
    WebDriverWait(driver, 15).until(EC.alert_is_present()).accept()


def reveal(driver, title):
    ui(driver, '//summary[normalize-space()=' + json.dumps(title) + ']').send_keys(Keys.ENTER)


def select(driver, path):
    ui(driver, TRACKER + "//input[@type='file']").send_keys(str(path))


def readback(driver):
    state = driver.execute_async_script("""
      const needle=arguments[0],done=arguments[arguments.length-1];
      (async()=>{
        const all=await browser.storage.local.get(null);
        const journal=all['journal:v1']??{};
        const permissions=await browser.permissions.getAll();
        const base={works:journal.works??[],manualSessions:(journal.occurrences??[]).length,
          metadataStored:JSON.stringify(all).includes(needle),hostGrants:permissions.origins.length,
          events:0,queue:0,receipts:0};
        if (!(await indexedDB.databases()).some(x=>x.name==='omniscrobbler-ledger')) return base;
        const db=await new Promise((ok,bad)=>{const r=indexedDB.open('omniscrobbler-ledger');r.onsuccess=()=>ok(r.result);r.onerror=()=>bad(r.error);});
        try {
          return await new Promise((ok,bad)=>{
            const t=db.transaction(['events','queue','receipts']);
            const events=t.objectStore('events').count(),queue=t.objectStore('queue').count(),receipts=t.objectStore('receipts').count();
            t.oncomplete=()=>ok({...base,events:events.result,queue:queue.result,receipts:receipts.result});
            t.onabort=()=>bad(t.error);
          });
        } finally {db.close();}
      })().then(done,()=>done(null));
    """, SYNTHETIC_NAME)
    assert state is not None, 'Could not inspect the disposable browser profile'
    assert {key: val for key, val in state.items() if key != 'works'} == {
        'manualSessions': 0, 'metadataStored': False, 'hostGrants': 0, 'events': 0, 'queue': 0, 'receipts': 0,
    }
    return {row['title']: row for row in state['works']}


opts = Options()
opts.binary_location = os.environ['FIREFOX_BINARY']
opts.add_argument('-headless')
opts.set_capability('unhandledPromptBehavior', 'ignore')
opts.set_preference('network.proxy.type', 1)
opts.set_preference('network.proxy.no_proxies_on', '')
for scheme in ('http', 'ssl'):
    opts.set_preference(f'network.proxy.{scheme}', '127.0.0.1')
    opts.set_preference(f'network.proxy.{scheme}_port', 1)

with tempfile.TemporaryDirectory(prefix='omni-mal-import-') as folder, webdriver.Firefox(
    options=opts, service=Service(os.environ['GECKODRIVER'], service_args=['--allow-system-access']),
) as d:
    browser = d.capabilities['browserVersion']
    assert browser == os.environ['E2_EXPECTED_FIREFOX_VERSION']
    assert d.install_addon(str(ARCHIVE), temporary=True) == ADDON_ID
    root = Path(folder)
    compressed = root / 'export.xml.gz'
    compressed.write_bytes(gzip.compress(MIXED.encode('utf-8'), mtime=0))
    bad = root / 'broken.xml.gz'
    bad.write_bytes(b'\x1f\x8b\x00')
    plain = root / 'anime.xml'
    plain.write_text('<myanimelist>' + anime(EXTRA, 831) + '</myanimelist>', encoding='utf-8')

    a = open_journal(d)
    verify_served_package(d, STAMP['files'])
    reveal(d, 'Import or restore journal data')
    reveal(d, 'Import MyAnimeList XML export')
    b = open_journal(d)
    ui(d, '//label[normalize-space(text()[1])="Title"]/input').send_keys(MANGA)
    Select(ui(d, '//label[normalize-space(text()[1])="Category"]/select')).select_by_value('book')
    button(d, 'Add work').send_keys(Keys.ENTER)
    say(d, 'Work saved.')
    duplicate = readback(d)
    assert list(duplicate) == [MANGA]

    d.switch_to.window(a)
    select(d, compressed)
    say(d, '1 new work(s) · 1 skipped')
    assert readback(d) == duplicate, 'Choosing an export wrote journal rows before confirmation'
    d.switch_to.window(b)
    Select(ui(d, '//select[@aria-label="Select work"]')).select_by_visible_text(MANGA + ' · book')
    confirm(d, 'Delete work')
    say(d, 'Work deleted. Undo is available.')
    assert readback(d) == {}
    d.switch_to.window(a)
    confirm(d, 'Import previewed works')
    say(d, 'Journal changed since this import preview. Select the file again.')
    assert readback(d) == {}, 'An unreviewed formerly skipped row was imported'

    select(d, bad)
    say(d, 'Invalid gzip tracker export.')
    assert readback(d) == {}
    select(d, compressed)
    say(d, '2 new work(s) · 0 skipped')
    reveal(d, 'Review new titles and progress')
    say(d, ANIME + ' (anime) · 3/12')
    say(d, MANGA + ' (manga) · 12/?')
    assert readback(d) == {}
    confirm(d, 'Import previewed works')
    say(d, '2 work(s) imported locally. No provider delivery.')
    imported = readback(d)
    assert set(imported) == {ANIME, MANGA}
    assert imported[ANIME]['status'] == 'active' and imported[MANGA]['status'] == 'planned'
    assert '1940041: progress 12/?.' in imported[MANGA]['note']

    d.switch_to.window(b)
    d.refresh()
    Select(ui(d, '//select[@aria-label="Select work"]')).select_by_visible_text(ANIME + ' · series')
    Select(ui(d, '//label[normalize-space(text()[1])="Change status"]/select')).select_by_value('finished')
    say(d, 'Status saved.')
    changed = readback(d)
    assert changed[ANIME]['status'] == 'finished' and changed[MANGA] == imported[MANGA]
    d.switch_to.window(a)
    confirm(d, 'Roll back import')
    say(d, 'Imported works changed after import. Nothing was removed.')
    assert readback(d) == changed, 'Rollback removed an edited or unrelated work'

    select(d, plain)
    say(d, '1 new work(s) · 0 skipped')
    confirm(d, 'Import previewed works')
    say(d, '1 work(s) imported locally. No provider delivery.')
    assert set(readback(d)) == {ANIME, MANGA, EXTRA}
    confirm(d, 'Roll back import')
    say(d, 'Import rolled back.')
    d.refresh()
    assert readback(d) == changed
    verify_served_package(d, STAMP['files'])
    assert verify_archive(ARCHIVE, STAMP, PACKAGE['sha']) == PACKAGE
    report = {'schema': 1, 'scope': 'exact-firefox-zip-mal-file-import', 'status': 'PASS', **PACKAGE,
        'browserVersion': browser, 'syntheticExportShape': True, 'nativeGzip': True, 'plainXml': True,
        'previewNoWrite': True, 'stalePreviewRejected': True, 'malformedGzipRejected': True,
        'editedWorkRollbackRejected': True, 'pristineRollbackPassed': True, 'savedWorks': 2,
        'manualSessions': 0, 'storedExportAccountMetadata': False, 'queueRows': 0, 'deliveryReceipts': 0,
        'hostGrants': 0}
    with Path(os.environ['E2_FIREFOX_RELEASE_REPORT']).open('x') as out:
        json.dump(report, out, indent=2)
        out.write('\n')
    print('PASS exact Firefox ZIP: provider-shaped .xml.gz and XML, stale preview and edited rollback rejected, safe rollback verified; no provider work', flush=True)
