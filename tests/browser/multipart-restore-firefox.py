"""Installed Firefox/Linux multipart preview, crash, stale restore and merge; fixture-only."""
import hashlib
import json
import os
import shutil
import signal
import sys
import tempfile
import time
from pathlib import Path

from selenium import webdriver
from selenium.common.exceptions import WebDriverException
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service
from selenium.webdriver.support.ui import WebDriverWait

from firefox_bidi import MainRealm

ADDON = "omniscrobbler@shivammahajan.com"
APP = Path(sys.argv[1] if len(sys.argv) > 1 else ".output/firefox-mv3").resolve()
DRIVER = os.environ.get("GECKODRIVER") or shutil.which("geckodriver")
OLD_ORDER_ONLY = os.environ.get("EXPECT_OLD_MULTIPART_ORDER_FAILURE") == "1"
REPEATED_DOWNLOAD = os.environ.get("CHECK_REPEATED_BACKUP_DOWNLOAD") == "1"
KILL_FINAL_TRANSACTION = os.environ.get("CHECK_FINAL_RESTORE_CRASH") == "1"
SECTION = "//h2[normalize-space()='Backup']/ancestor::section[1]"
AT = 1740787200000
assert DRIVER and sys.platform.startswith("linux")
assert json.loads(APP.joinpath("manifest.json").read_text())["browser_specific_settings"]["gecko"]["id"] == ADDON


def bytes_json(value):
    return json.dumps(value, separators=(",", ":"), ensure_ascii=False).encode("utf-8")


def archive(path):
    parts = []
    paths = []
    previous = "0" * 64
    for index, span in enumerate((range(1000), range(1000, 1002)), 1):
        records = [{
            "id": f"fixture-archive-{i:04}", "createdAt": AT, "status": "pending", "attempts": 0,
            "delivered": {}, "resolutionPending": False,
            "state": {
                "connectorId": "fixture", "kind": "movie", "rawTitle": f"Archived title {i:04}",
                "url": "https://example.test/watch", "progress": 1, "paused": False, "capturedAt": AT,
            },
        } for i in span]
        name = f"fixture-multipart-part-{index}.json"
        data = bytes_json({
            "version": 2, "exportedAt": AT, "credentialStoresIncluded": False,
            "store": {"history": records},
        })
        part = path / name
        part.write_bytes(data)
        digest = hashlib.sha256(data).hexdigest()
        descriptor = {
            "index": index, "filename": name, "bytes": len(data),
            "occurrenceCount": len(records), "sha256": digest,
        }
        parts.append(descriptor)
        paths.append(part)
        previous = hashlib.sha256(bytes_json(
            [previous, index, name, len(data), len(records), digest],
        )).hexdigest()
    manifest = path / "fixture-multipart-manifest.json"
    manifest.write_bytes(bytes_json({
        "schemaVersion": 2, "format": "portable-backup-v2-chain",
        "occurrenceCount": 1002, "parts": parts, "chainSha256": previous,
    }))
    return manifest, paths


def navigate(browser, route):
    known = set(browser.window_handles)
    browser.set_context("chrome")
    try:
        target = browser.execute_script("""
          const {ExtensionParent}=ChromeUtils.importESModule('resource://gre/modules/ExtensionParent.sys.mjs');
          const target=ExtensionParent.GlobalManager.getExtension(arguments[0]).baseURI.spec+'options.html'+arguments[1];
          gBrowser.selectedTab=gBrowser.addTab(target,{
            triggeringPrincipal:Services.scriptSecurityManager.getSystemPrincipal(),
          });
          return target;
        """, ADDON, route)
    finally:
        browser.set_context("content")
    browser.switch_to.window(WebDriverWait(browser, 15).until(
        lambda d: next(iter(set(d.window_handles) - known), False)))
    WebDriverWait(browser, 15).until(lambda d: d.current_url == target)


def browser_open(profile, downloads=None):
    opts = Options()
    opts.add_argument("-headless")
    opts.add_argument("-profile")
    opts.add_argument(str(profile))
    if KILL_FINAL_TRANSACTION:
        opts.set_capability("webSocketUrl", True)
    if os.environ.get("FIREFOX_BINARY"):
        opts.binary_location = os.environ["FIREFOX_BINARY"]
    opts.set_preference("extensions.webextensions.uuids", json.dumps({
        ADDON: "6927a690-456a-46bc-8f2b-8667787c4daa",
    }))
    if downloads:
        opts.set_preference("browser.download.dir", str(downloads))
        opts.set_preference("browser.download.folderList", 2)
        opts.set_preference("browser.download.useDownloadDir", True)
        opts.set_preference("browser.helperApps.neverAsk.saveToDisk", "application/json")
    opts.set_preference("network.proxy.type", 1)
    for scheme in ("http", "ssl"):
        opts.set_preference(f"network.proxy.{scheme}", "127.0.0.1")
        opts.set_preference(f"network.proxy.{scheme}_port", 1)
    opts.set_preference("network.proxy.no_proxies_on", "")
    browser = webdriver.Firefox(options=opts, service=Service(
        executable_path=DRIVER, service_args=["--allow-system-access"]))
    assert Path(browser.capabilities["moz:profile"]).resolve() == profile
    assert browser.install_addon(str(APP), temporary=True) == ADDON
    navigate(browser, "#history")
    WebDriverWait(browser, 15).until(lambda d: ledger(d).get("ready"))
    return browser


def ledger(browser, mode="inspect"):
    result = browser.execute_async_script("""
      const m=arguments[0], at=arguments[1], done=arguments[arguments.length-1];
      (async()=>{
        if (!(await indexedDB.databases()).some(x=>x.name==='omniscrobbler-ledger')) return {ready:false};
        const db=await new Promise((ok,bad)=>{const r=indexedDB.open('omniscrobbler-ledger');r.onsuccess=()=>ok(r.result);r.onerror=()=>bad(r.error);});
        const accountKey='backends:trakt';
        const record=(id,title)=>({id,createdAt:at,status:'pending',attempts:0,delivered:{},resolutionPending:false,
          state:{connectorId:'fixture',kind:'movie',rawTitle:title,url:'https://example.test/watch',progress:1,paused:false,capturedAt:at}});
        const stores=['events','queue','receipts','sessions','meta'];
        const queue={eventId:'account-local-start',backendId:'trakt',accountId:'disposable-account-generation',
          status:'pending',nextAttemptAt:Number.MAX_SAFE_INTEGER,attempts:0};
        try {
          if(m==='seed') {
            await browser.storage.local.set({[accountKey]:{enabled:false,fixture:'leave-exactly-as-is'}});
            await new Promise((ok,bad)=>{
              const t=db.transaction(stores,'readwrite',{durability:'strict'}), events=t.objectStore('events');
              events.add({...record('fixture-archive-0000','Keep corrected local title'),status:'sent',delivered:{trakt:'ok'}});
              events.add(record('account-local-start','Unrelated queued fixture'));
              t.objectStore('queue').add(queue);
              t.objectStore('receipts').add({eventId:'fixture-archive-0000',backendId:'trakt',accountId:queue.accountId,
                outcome:'ok',outcomeAt:at,attempts:1});
              t.oncomplete=ok;t.onabort=()=>bad(t.error);
            });
          } else if(m==='bulk-source') {
            await new Promise((ok,bad)=>{
              const t=db.transaction('events','readwrite',{durability:'strict'}), events=t.objectStore('events');
              for(let i=0;i<1001;i++) events.add(record('source-'+i, 'Fixture export '+i));
              t.oncomplete=ok;t.onabort=()=>bad(t.error);
            });
          } else if(m==='concurrent') {
            await new Promise((ok,bad)=>{
              const t=db.transaction('events','readwrite',{durability:'strict'});
              t.objectStore('events').add(record('fixture-archive-0001','Concurrent correction'));
              t.oncomplete=ok;t.onabort=()=>bad(t.error);
            });
          } else if(m==='age-lease'||m==='age-detached-lease') {
            const locks=(await navigator.locks.query()).held.filter(l=>l.name.startsWith('omni:scratch:'));
            const owned=m==='age-lease';
            if(locks.length!==(owned?1:0)) throw new Error('Unexpected native scratch ownership');
            await new Promise((ok,bad)=>{
              const t=db.transaction('meta','readwrite',{durability:'strict'}), meta=t.objectStore('meta');
              const r=meta.getAll(IDBKeyRange.bound('cs-104:scratch:','cs-104:scratch;',true,true));
              r.onsuccess=()=>{
                if(r.result.length!==1||r.result[0].deleting||
                   (owned && locks[0].name!=='omni:scratch:'+r.result[0].name)){t.abort();return;}
                meta.put({...r.result[0],expiresAt:Date.now()-10000});
              };
              t.oncomplete=ok;t.onabort=()=>bad(t.error);
            });
          }
          const account=(await browser.storage.local.get(accountKey))[accountKey];
          const databases=(await indexedDB.databases()).map(row=>row.name);
          return await new Promise((ok,bad)=>{
            const t=db.transaction(stores), events=t.objectStore('events'), meta=t.objectStore('meta');
            const qs=t.objectStore('queue').getAll(), rs=t.objectStore('receipts').getAll(),
              ss=t.objectStore('sessions').getAll(), keys=events.getAllKeys(), ms=meta.getAllKeys(),
              original=events.get('fixture-archive-0000'), concurrent=events.get('fixture-archive-0001');
            t.oncomplete=()=>ok({ready:ms.result.includes('migrationVersion'), ids:keys.result,
              local:original.result?.state.rawTitle, concurrent:concurrent.result?.state.rawTitle,
              q:qs.result,r:rs.result,s:ss.result,account,
              staged:ms.result.filter(k=>k.startsWith('cs-104:restore:')).length,
              leases:ms.result.filter(k=>k.startsWith('cs-104:scratch:')),
              scratch:databases.filter(n=>n.startsWith('omniscrobbler-cs104-scratch-')),
            });
            t.onabort=()=>bad(t.error);
          });
        } finally {db.close();}
      })().then(done,e=>done({error:String(e)}));
    """, mode, AT)
    assert "error" not in result, result
    return result


def click(browser, text):
    wait = WebDriverWait(browser, 15)
    wait.until(lambda b: next((e for e in b.find_elements(
        By.XPATH, SECTION + "//button[normalize-space()='" + text + "']") if e.is_enabled()), False)).send_keys(Keys.ENTER)


def contains(browser, text):
    WebDriverWait(browser, 20).until(lambda d: text in d.find_element(By.XPATH, SECTION).text)


def select_archive(browser, manifest, parts):
    section = WebDriverWait(browser, 15).until(lambda d: d.find_element(By.XPATH, SECTION))
    section.find_element(By.CSS_SELECTOR, "label input[type=file]:not([multiple]):not(.import input)").send_keys(str(manifest))
    control = section.find_element(By.CSS_SELECTOR, "input[type=file][multiple]")
    control.send_keys("\n".join(str(part) for part in reversed(parts)))
    assert browser.execute_script("return [...arguments[0].files].map(f=>f.name);", control) == [
        p.name for p in reversed(parts)
    ]


def preserve(actual, initial):
    for key in ("q", "r", "s", "account", "local"):
        assert actual[key] == initial[key], (key, actual[key], initial[key])


def close(browser):
    try:
        browser.quit()
    except WebDriverException:
        pass


def kill_disposable(browser, profile):
    pid = int(browser.capabilities["moz:processID"])
    proc = Path(f"/proc/{pid}")
    argv = proc.joinpath("cmdline").read_bytes().rstrip(b"\0").decode().split("\0")
    assert pid > 1 and proc.stat().st_uid == os.getuid()
    assert "firefox" in Path(os.readlink(proc / "exe")).name.lower()
    assert any(value in ("-profile", "--profile") and argv[i + 1] == str(profile)
               for i, value in enumerate(argv[:-1])), "Refusing to signal an unverified profile"
    fd = os.pidfd_open(pid)
    try:
        signal.pidfd_send_signal(fd, signal.SIGKILL)
    finally:
        os.close(fd)
    deadline = time.monotonic() + 8
    while time.monotonic() < deadline:
        try:
            if proc.joinpath("stat").read_text().split(") ", 1)[1].startswith("Z "):
                return
        except FileNotFoundError:
            return
        time.sleep(0.05)
    raise RuntimeError("Disposable Firefox did not stop")


def stop_inside_final_transaction(browser, profile):
    realm = MainRealm(browser)
    try:
        # Observe a real application add() and a read in that same native transaction.
        # Bounded native get() requests prevent auto-commit before the OS interrupt.
        assert realm.evaluate(r'''
          (() => {
            const native = IDBObjectStore.prototype.add;
            const witness = window.restoreCrashWitness = {
              requested: false, added: false, readableInsideTransaction: false,
              completed: false, aborted: false, keepaliveReads: 0,
            };
            IDBObjectStore.prototype.add = function (row, ...rest) {
              const req = native.call(this, row, ...rest);
              const tx = this.transaction;
              if (witness.requested || this.name !== 'events' || tx.mode !== 'readwrite' ||
                  tx.db.name !== 'omniscrobbler-ledger' || !/^fixture-archive-\d{4}$/.test(row?.id))
                return req;
              witness.requested = true;
              witness.id = row.id;
              witness.durability = tx.durability;
              tx.addEventListener('complete', () => witness.completed = true);
              tx.addEventListener('abort', () => witness.aborted = true);
              req.addEventListener('success', () => {
                witness.added = true;
                const start = performance.now();
                const retain = () => {
                  const read = this.get(row.id);
                  read.onsuccess = () => {
                    witness.readableInsideTransaction ||= read.result?.id === row.id;
                    witness.keepaliveReads++;
                    if (performance.now() - start < 25_000) retain();
                  };
                };
                retain();
              });
              return req;
            };
            return true;
          })()
        ''') is True
        click(browser, "Restore verified backup")
        def active_write(_):
            witness = json.loads(realm.evaluate("JSON.stringify(window.restoreCrashWitness)"))
            return witness if witness["added"] and witness["readableInsideTransaction"] else False
        proof = WebDriverWait(browser, 12).until(active_write)
        assert proof["durability"] == "strict", proof
        assert proof["keepaliveReads"] > 0 and not proof["completed"] and not proof["aborted"], proof
        assert not realm.evaluate("document.body.textContent.includes('No delivery was queued.')")
        kill_disposable(browser, profile)
        print("Real final restore transaction: strict, IndexedDB add succeeded, row visible inside "
              "that transaction, no commit or success notice before PID-attested SIGKILL")
    finally:
        realm.close()


if KILL_FINAL_TRANSACTION:
    with tempfile.TemporaryDirectory(prefix="omni-final-restore-crash-") as temp:
        root = Path(temp).resolve()
        profile = root / "firefox"
        profile.mkdir()
        manifest, parts = archive(root)
        browser = browser_open(profile)
        try:
            version = browser.capabilities["browserVersion"]
            initial = ledger(browser, "seed")
            navigate(browser, "#preferences")
            select_archive(browser, manifest, parts)
            click(browser, "Verify backup and preview")
            contains(browser, "1001 new entries; 1 already present. Nothing has been restored.")
            stop_inside_final_transaction(browser, profile)
        finally:
            close(browser)

        browser = browser_open(profile)
        try:
            restarted = ledger(browser)
            assert restarted["ids"] == initial["ids"]
            preserve(restarted, initial)
            assert restarted["staged"] == 1002 and len(restarted["leases"]) == len(restarted["scratch"]) == 1
            ledger(browser, "age-detached-lease")
        finally:
            close(browser)

        browser = browser_open(profile)
        try:
            def reclaimed(d):
                s = ledger(d)
                return s if not s["leases"] and not s["scratch"] and not s["staged"] else False
            clean = WebDriverWait(browser, 12).until(reclaimed)
            assert clean["ids"] == initial["ids"]
            preserve(clean, initial)
            navigate(browser, "#preferences")
            select_archive(browser, manifest, parts)
            click(browser, "Verify backup and preview")
            contains(browser, "1001 new entries; 1 already present. Nothing has been restored.")
            click(browser, "Restore verified backup")
            contains(browser, "Restored 1001 entries; 1 already present. No delivery was queued.")
            done = ledger(browser)
            assert set(done["ids"]) == {"account-local-start", *(f"fixture-archive-{i:04}" for i in range(1002))}
            preserve(done, initial)
            assert not done["staged"] and not done["leases"] and not done["scratch"]
            kill_disposable(browser, profile)
        finally:
            close(browser)

        browser = browser_open(profile)
        try:
            assert ledger(browser) == done
            print(f"PASS Firefox {version}: kill during a real restore write left no partial History; "
                  "expired staging reclaimed separately; acknowledged retry survived a second SIGKILL "
                  "with the fixture queue/receipts/account unchanged")
        finally:
            close(browser)
    raise SystemExit(0)


if REPEATED_DOWNLOAD:
    with tempfile.TemporaryDirectory(prefix="omni-repeated-downloads-") as temp:
        root = Path(temp).resolve()
        downloads, source, target = [root / item for item in ("downloads", "source", "target")]
        for item in (downloads, source, target):
            item.mkdir()
        browser = browser_open(source, downloads)
        try:
            version = browser.capabilities["browserVersion"]
            ledger(browser, "seed")
            baseline = ledger(browser, "bulk-source")
            assert len(baseline["ids"]) == 1003
            navigate(browser, "#preferences")
            bundles = []
            for _ in range(2):
                initial_files = set(downloads.iterdir())
                click(browser, "Export restorable backup")
                button = WebDriverWait(browser, 20).until(lambda d: next((b for b in d.find_elements(
                    By.XPATH, SECTION + "//button[normalize-space()='Download manifest']") if b.is_enabled()), False))
                manifest = downloads / button.get_attribute("title")
                assert manifest.name.endswith("-manifest.json") and manifest not in initial_files
                stem = manifest.name.removesuffix("-manifest.json")
                button.send_keys(Keys.ENTER)
                WebDriverWait(browser, 20).until(lambda d: manifest.is_file() and not list(downloads.glob("*.part")))
                verified = json.loads(manifest.read_text())
                assert verified["occurrenceCount"] == 1003 and len(verified["parts"]) == 2
                saved_parts = []
                for part in verified["parts"]:
                    assert part["filename"] == f'{stem}-part-{part["index"]}.json'
                    path = downloads / part["filename"]
                    assert path not in initial_files
                    click(browser, part["filename"])
                    WebDriverWait(browser, 20).until(lambda d: path.is_file() and not list(downloads.glob("*.part")))
                    content = path.read_bytes()
                    assert len(content) == part["bytes"] and hashlib.sha256(content).hexdigest() == part["sha256"]
                    saved_parts.append(path)
                assert set(downloads.iterdir()) - initial_files == {manifest, *saved_parts}
                bundles.append((manifest, saved_parts))
            assert bundles[0][0] != bundles[1][0]
            preserved = ledger(browser)
            assert preserved["ids"] == baseline["ids"]
            preserve(preserved, baseline)
        finally:
            close(browser)
        browser = browser_open(target)
        try:
            assert not ledger(browser)["ids"]
            navigate(browser, "#preferences")
            select_archive(browser, *bundles[1])
            click(browser, "Verify backup and preview")
            contains(browser, "1003 new entries; 0 already present")
            assert not ledger(browser)["ids"]
            click(browser, "Restore verified backup")
            contains(browser, "Restored 1003 entries; 0 already present. No delivery was queued.")
            merged = ledger(browser)
            assert merged["ids"] == baseline["ids"]
            assert not merged["q"] and not merged["r"] and not merged["s"] and not merged.get("account")
            print(f"PASS Firefox {version}: two native multipart downloads in the same directory, different complete "
                  "manifest stems with byte-verified parts, second bundle restored without filename edits or delivery replay")
        finally:
            close(browser)
    raise SystemExit(0)


with tempfile.TemporaryDirectory(prefix="omni-multipart-rehearsal-") as temp:
    scratch = Path(temp).resolve()
    profile = scratch / "firefox"
    profile.mkdir()
    manifest, parts = archive(scratch)
    browser = browser_open(profile)
    try:
        version = browser.capabilities["browserVersion"]
        initial = ledger(browser, "seed")
        assert len(initial["ids"]) == 2
        navigate(browser, "#preferences")
        select_archive(browser, manifest, parts)
        if OLD_ORDER_ONLY:
            click(browser, "Restore multipart backup")
            contains(browser, "Archive part order, name or length mismatch")
            state = ledger(browser)
            preserve(state, initial)
            assert state["ids"] == initial["ids"] and state["staged"] == 0
            print(f"RED Firefox {version}: valid exact files selected in reverse order were rejected; no live state changed")
            raise SystemExit(0)
        click(browser, "Verify backup and preview")
        contains(browser, "1001 new entries; 1 already present. Nothing has been restored.")
        staged = ledger(browser, "age-lease")
        assert staged["ids"] == initial["ids"] and staged["staged"] == 1002
        preserve(staged, initial)
        assert len(staged["leases"]) == len(staged["scratch"]) == 1
        print(f"Firefox {version}: 1,002 rows staged through the real file input; killing before consent to restore")
        kill_disposable(browser, profile)
    finally:
        close(browser)

    browser = browser_open(profile)
    try:
        def reclaimed(d):
            state = ledger(d)
            return state if state["staged"] == 0 and not state["leases"] and not state["scratch"] else False
        reopened = WebDriverWait(browser, 15).until(reclaimed)
        assert reopened["ids"] == initial["ids"]
        preserve(reopened, initial)
        navigate(browser, "#preferences")
        preferences = browser.current_window_handle
        select_archive(browser, manifest, parts)
        click(browser, "Verify backup and preview")
        contains(browser, "1001 new entries; 1 already present. Nothing has been restored.")
        navigate(browser, "#history")
        concurrent = ledger(browser, "concurrent")
        browser.switch_to.window(preferences)
        click(browser, "Restore verified backup")
        contains(browser, "History changed since the preview. Nothing was restored.")
        assert ledger(browser)["ids"] == concurrent["ids"]
        click(browser, "Verify backup and preview")
        contains(browser, "1000 new entries; 2 already present. Nothing has been restored.")
        click(browser, "Restore verified backup")
        contains(browser, "Restored 1000 entries; 2 already present. No delivery was queued.")
        final = ledger(browser)
        assert set(final["ids"]) == {"account-local-start", *(f"fixture-archive-{i:04}" for i in range(1002))}
        assert final["concurrent"] == "Concurrent correction"
        preserve(final, initial)
        assert final["staged"] == 0 and not final["leases"] and not final["scratch"]
        browser.refresh()
        WebDriverWait(browser, 15).until(lambda d: d.execute_script("return document.readyState") == "complete")
        assert WebDriverWait(browser, 15).until(lambda d: ledger(d).get("ready"))
        assert ledger(browser) == final
        print(f"PASS Firefox {version}: reversed picker order, verify-only, real process crash before commit "
              "and expiry reclamation, stale second tab, explicit exact merge, existing queue/receipt/account unchanged")
    finally:
        close(browser)
