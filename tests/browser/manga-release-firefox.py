"""Verify occurrence-only release review in the real installed Firefox popup document."""
from contextlib import nullcontext
import json
import os
import shutil
import time
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import parse_qs, quote, urlsplit

from selenium import webdriver
from selenium.common.exceptions import TimeoutException
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service
from selenium.webdriver.support import expected_conditions as EC
from selenium.webdriver.support.ui import Select, WebDriverWait

from firefox_bidi import MainRealm
from firefox_bfcache_proof import wait_for_capture
from firefox_package_proof import verify_archive, verify_served_package
from firefox_playback_native import FirefoxPlaybackNative
from firefox_open_tab_diagnostics import (
    read_open_tab_outcomes, sanitized_driver_tail, stock_firefox_driver_log,
    watch_open_tab_outcomes,
)

ADDON = "omniscrobbler@shivammahajan.com"
SOURCE = Path(__file__).with_name("manga-release-state.cjs").read_text().strip()
assert SOURCE.startswith("module.exports = ")
SOURCE = SOURCE.removeprefix("module.exports = ").removesuffix(";")
driver_binary = os.environ.get("GECKODRIVER") or shutil.which("geckodriver")
if not driver_binary:
    raise RuntimeError("Supply an installed geckodriver; Selenium Manager is intentionally not used.")
options = Options()
options.add_argument("-headless")
toast_gestures = os.environ.get("E2_JOURNEY") == "video-toast-gestures"
export_heartbeat = os.environ.get("E2_JOURNEY") == "video-export-heartbeat"
registration_drift = os.environ.get("E2_JOURNEY") == "video-registration-drift"
article_attention = os.environ.get("E2_JOURNEY") == "article-attention"
fallback_audio = os.environ.get("E2_JOURNEY") == "audio-fallback"
custom_audio = fallback_audio or os.environ.get("E2_JOURNEY") == "custom-audio"
structured_journal = os.environ.get("E2_JOURNEY") == "structured-journal"
blocklist_pending = os.environ.get("E2_JOURNEY") == "blocklist-pending"
private_capture = os.environ.get("E2_JOURNEY") == "private-capture"
pdf_visibility = os.environ.get("E2_JOURNEY") == "pdf-visibility"
cleanup_rule_review = os.environ.get("E2_JOURNEY") == "cleanup-rule-review"
debug_log_privacy = os.environ.get("E2_JOURNEY") == "debug-log-privacy"
music_clear_review = os.environ.get("E2_JOURNEY") == "music-clear-review"
lookup_policy = os.environ.get("E2_JOURNEY") == "popup-lookup-policy"
completion_policy = os.environ.get("E2_JOURNEY") == "completion-lookup-policy"
now_playing_policy = os.environ.get("E2_JOURNEY") == "now-playing-policy"
confirmation_policy = os.environ.get("E2_JOURNEY") == "confirmation-policy"
sites_first_use_reflow = os.environ.get("E2_JOURNEY") == "sites-first-use-reflow"
learning_draft_recovery = os.environ.get("E2_JOURNEY") == "learning-draft-recovery"
learning_delete_review = os.environ.get("E2_JOURNEY") == "learning-delete-review"
library_private_delete_review = os.environ.get("E2_JOURNEY") == "library-private-delete-review"
library_link_review = os.environ.get("E2_JOURNEY") == "library-link-review"
journal_progress_removal = os.environ.get("E2_JOURNEY") == "journal-progress-removal"
journal_progress_intent = os.environ.get("E2_JOURNEY") == "journal-progress-intent"
journal_work_form = os.environ.get("E2_JOURNEY") == "journal-work-form"
journal_relationship_review = os.environ.get("E2_JOURNEY") == "journal-relationship-review"
journal_session_review = os.environ.get("E2_JOURNEY") == "journal-session-review"
journal_bulk_review = os.environ.get("E2_JOURNEY") == "journal-bulk-review"
journal_activity_undo = os.environ.get("E2_JOURNEY") == "journal-activity-undo"
journal_edition_review = os.environ.get("E2_JOURNEY") == "journal-edition-review"
cancel_review = os.environ.get("E2_JOURNEY") == "cancel-review"
confirmation_review = os.environ.get("E2_JOURNEY") == "confirmation-review"
history_edit_review = os.environ.get("E2_JOURNEY") == "history-edit-review"
queued_history_edit = os.environ.get("E2_JOURNEY") == "queued-history-edit"
if learning_draft_recovery or learning_delete_review or library_private_delete_review or pdf_visibility or music_clear_review or journal_session_review or journal_relationship_review or journal_work_form or journal_progress_intent or journal_progress_removal:
    options.set_capability("unhandledPromptBehavior", "ignore")
if export_heartbeat or article_attention or custom_audio or structured_journal or blocklist_pending or private_capture or pdf_visibility or confirmation_policy or confirmation_review or cancel_review or journal_edition_review or journal_activity_undo or journal_bulk_review or journal_session_review or journal_relationship_review or journal_work_form or journal_progress_intent or sites_first_use_reflow or learning_draft_recovery or learning_delete_review or library_private_delete_review or library_link_review or journal_progress_removal or toast_gestures:
    options.set_capability("webSocketUrl", True)
legacy_bfcache = (os.environ.get("E2_JOURNEY") == "video-bfcache" and
                  os.environ.get("EXPECT_LEGACY_DOCUMENT_IDENTITY") == "1")
if legacy_bfcache:
    options.set_capability("webSocketUrl", True)
if os.environ.get("FIREFOX_BINARY"):
    options.binary_location = os.environ["FIREFOX_BINARY"]
playback_journey = toast_gestures or os.environ.get("E2_JOURNEY") in ("video-bfcache", "video-background-restart")
background_restart = os.environ.get("E2_JOURNEY") == "video-background-restart"
manual_history_draft = os.environ.get("E2_JOURNEY") == "manual-history-draft"
manual_history_journey = os.environ.get("E2_JOURNEY") == "manual-history"
history_clear_journey = os.environ.get("E2_JOURNEY") == "history-clear-confirmation"
single_history_delete = os.environ.get("E2_JOURNEY") == "history-delete-claim"
alternate_resume_journey = os.environ.get("E2_JOURNEY") == "alternate-resume-cross-tab"
history_civil_date_journey = os.environ.get("E2_JOURNEY") == "history-civil-date"
saved_matches_cross_tab = os.environ.get("E2_JOURNEY") == "saved-matches-cross-tab"
stats_read_journey = os.environ.get("E2_JOURNEY") == "stats-read-state"
blocklist_cross_tab = os.environ.get("E2_JOURNEY") == "blocklist-cross-tab"
thresholds_cross_tab = os.environ.get("E2_JOURNEY") == "thresholds-cross-tab"
site_policy_cross_tab = os.environ.get("E2_JOURNEY") == "site-policy-cross-tab"
library_private_edit = os.environ.get("E2_JOURNEY") == "library-private-edit"
library_history_retire = os.environ.get("E2_JOURNEY") == "library-history-retire"
site_scope_journey = os.environ.get("E2_JOURNEY") in ("custom-site-scope", "site-recovery-forget")
archive = os.environ.get("E2_FIREFOX_RELEASE_ARCHIVE")
package_proof = None
if archive:
    assert (playback_journey or manual_history_journey or manual_history_draft or history_clear_journey or single_history_delete or alternate_resume_journey or site_scope_journey
            or history_civil_date_journey or blocklist_cross_tab or thresholds_cross_tab or site_policy_cross_tab or library_private_edit or library_history_retire
            or stats_read_journey or saved_matches_cross_tab or custom_audio or structured_journal or private_capture or pdf_visibility or cleanup_rule_review or debug_log_privacy or music_clear_review or lookup_policy or completion_policy or now_playing_policy or confirmation_policy or confirmation_review or cancel_review or journal_edition_review or journal_activity_undo or journal_bulk_review or journal_session_review or journal_relationship_review or journal_work_form or journal_progress_intent or sites_first_use_reflow or learning_draft_recovery or learning_delete_review or library_private_delete_review or library_link_review or journal_progress_removal or history_edit_review or queued_history_edit)
    assert not (os.environ.get("EXPECT_NO_PLAYBACK_DOCUMENT")
                or os.environ.get("EXPECT_OLD_VIDEO_BFCACHE")
                or os.environ.get("EXPECT_OLD_UNFENCED_CLEAR"))
    archive = Path(archive).resolve(strict=True)
    package_stamp = json.loads(Path(os.environ["E2_BUILD_STAMP"]).read_text())
    package_proof = verify_archive(archive, package_stamp, os.environ["E2_RELEASE_SOURCE_SHA"])

options.set_preference("network.proxy.type", 1)
for scheme in ("http", "ssl"):
    options.set_preference("network.proxy." + scheme, "127.0.0.1")
    options.set_preference("network.proxy." + scheme + "_port", 1)
options.set_preference("network.proxy.no_proxies_on",
                       "127.0.0.1,localhost" if playback_journey or export_heartbeat or registration_drift or article_attention or custom_audio or structured_journal or blocklist_pending or private_capture or pdf_visibility or os.environ.get("E2_JOURNEY") in ("video-route", "video-permission", "video-rendered", "video-focus", "video-local-completion", "video-registration", "article-fence", "reader-focus", "reader-rendered", "video-bfcache") else "")

if cleanup_rule_review or debug_log_privacy or manual_history_draft or lookup_policy or completion_policy or now_playing_policy or confirmation_policy or confirmation_review or cancel_review or journal_edition_review or journal_activity_undo or journal_bulk_review or journal_session_review or journal_relationship_review or journal_work_form or sites_first_use_reflow or learning_draft_recovery or learning_delete_review or library_private_delete_review or library_link_review or journal_progress_intent or journal_progress_removal:
    from firefox_lookup_policy import configure_proxy
    configure_proxy(options, direct_hosts="localhost" if completion_policy or now_playing_policy else "")

if debug_log_privacy:
    debug_download_dir = TemporaryDirectory(prefix="omni-debug-log-")
    debug_downloads = Path(debug_download_dir.name)
    options.set_preference("browser.download.folderList", 2)
    options.set_preference("browser.download.dir", str(debug_downloads))
    options.set_preference("browser.download.useDownloadDir", True)
    options.set_preference("browser.helperApps.neverAsk.saveToDisk", "application/json")
    options.set_preference("browser.download.alwaysOpenPanel", False)
    options.set_preference("browser.download.always_ask_before_handling_new_types", False)

if sites_first_use_reflow:
    os.environ.setdefault("MOZ_HEADLESS_WIDTH", "1920")
    os.environ.setdefault("MOZ_HEADLESS_HEIGHT", "1800")

if custom_audio or structured_journal:
    from firefox_custom_audio import protected_test_audio

with stock_firefox_driver_log(legacy_bfcache) as driver_log, (
    protected_test_audio() if custom_audio or structured_journal else nullcontext()
), webdriver.Firefox(
    options=options,
    service=Service(executable_path=driver_binary, service_args=["--allow-system-access"],
                    log_output=driver_log),
) as driver:
    wait = WebDriverWait(driver, 20)
    if archive:
        assert driver.capabilities["browserVersion"] == os.environ["E2_EXPECTED_FIREFOX_VERSION"], (
            "Installed Firefox version does not match the expected test lane"
        )
    extension = archive if archive else Path(".output/firefox-mv3").resolve()
    assert driver.install_addon(str(extension), temporary=True) == ADDON
    driver.set_context("chrome")
    base = driver.execute_script("""
      const { ExtensionParent } = ChromeUtils.importESModule(
        'resource://gre/modules/ExtensionParent.sys.mjs'
      );
      return ExtensionParent.GlobalManager.getExtension(arguments[0]).baseURI.spec;
    """, ADDON).rstrip("/")
    driver.set_context("content")

    def navigate(route):
        target = base + route
        before = set(driver.window_handles)
        driver.set_context("chrome")
        try:
            driver.execute_script("""
                gBrowser.selectedTab = gBrowser.addTab(arguments[0], {
                    triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal(),
                });
            """, target)
        finally:
            driver.set_context("content")
        driver.switch_to.window(wait.until(lambda d: next(iter(set(d.window_handles) - before), False)))
        wait.until(lambda d: d.current_url == target)

    if archive:
        navigate("/options.html#history")
        verify_served_package(driver, package_stamp["files"])

    def state(mode):
        result = driver.execute_async_script(
            "const done=arguments[arguments.length-1];"
            + "(" + SOURCE + ")(" + json.dumps({"mode": mode}) + ")"
            + ".then(value=>done({value}),error=>done({error:String(error)}));"
        )
        assert "error" not in result, result
        return result.get("value")

    def card(name, label):
        path = "//article[p[normalize-space()='" + name + "']]"
        return driver.find_elements(By.XPATH, path + "//button[normalize-space()='" + label + "']")

    def grant_fixture_permission(pattern):
        driver.set_context("chrome")
        try:
            result = driver.execute_async_script("""
                const done=arguments[arguments.length-1];
                (async()=>{
                  const {ExtensionPermissions}=ChromeUtils.importESModule('resource://gre/modules/ExtensionPermissions.sys.mjs');
                  const {ExtensionParent}=ChromeUtils.importESModule('resource://gre/modules/ExtensionParent.sys.mjs');
                  const extension=ExtensionParent.GlobalManager.getExtension(arguments[0]);
                  await ExtensionPermissions.add(arguments[0],{permissions:[],origins:[arguments[1]],data_collection:[]},extension);
                })().then(()=>done({ok:true}),error=>done({error:String(error)}));
            """, ADDON, pattern)
            assert result.get("ok"), result
        finally:
            driver.set_context("content")

    def decide_native_host_prompt(pattern, allow, custom_form=False, observe_grant_page=None):
        """Drive the real Firefox doorhanger with WebDriver key input, not a profile pregrant."""
        if custom_form:
            assert driver.current_url == base + "/options.html#sites"
            trigger = wait.until(lambda d: next((e for e in d.find_elements(By.CSS_SELECTOR,
                "form.custom-site-form button[type=submit]") if e.is_enabled()), False))
        else:
            navigate("/options.html?grant=" + quote(pattern, safe="") + "#sites")
            caption = "Allow " + pattern
            trigger = wait.until(lambda d: next((e for e in d.find_elements(By.TAG_NAME, "button")
                if e.get_attribute("textContent").strip() == caption and e.is_enabled()), False))
        if observe_grant_page is not None:
            observe_grant_page()
        trigger.send_keys(Keys.ENTER)
        driver.set_context("chrome")
        try:
            def prompt_matches_scope(d):
                return d.execute_script("""
                    const expectedBase=arguments[0], host=arguments[1], customForm=arguments[2];
                    const selected=gBrowser.selectedBrowser;
                    const id='addon-webext-permissions';
                    const prompt=PopupNotifications.getNotification(id, selected);
                    const panel=PopupNotifications.panel;
                    const shown=[...panel.children].filter(node=>
                      node.getAttribute('popupid')===id && !node.hidden);
                    const entry=shown[0];
                    return Boolean(prompt && prompt.browser===selected && panel.state==='open' &&
                      shown.length===1 && entry.button?.label==='Allow' &&
                      entry.secondaryButton?.label==='Deny' &&
                      (customForm ? selected.currentURI.spec===expectedBase+'/options.html#sites' :
                        selected.currentURI.spec.startsWith(expectedBase+'/options.html?grant=')) &&
                      entry.getAttribute('name')==='OmniScrobbler' &&
                      entry.getAttribute('icon')===expectedBase+'/icon/32.png' &&
                      entry.querySelector('#addon-webext-perm-list-required')?.textContent.includes(host));
                """, base, urlsplit(pattern).hostname, custom_form)
            wait.until(prompt_matches_scope)
            target = wait.until(lambda d: next((e for e in d.find_elements(By.CSS_SELECTOR,
                "#addon-webext-permissions-notification " + (
                  ".popup-notification-primary-button" if allow else ".popup-notification-secondary-button"))
                if e.is_displayed() and e.is_enabled()), False))
            target.send_keys(Keys.SPACE)
            wait.until(lambda d: d.execute_script("return PopupNotifications.panel.state==='closed';"))
        finally:
            driver.set_context("content")
        want = [allow, allow, allow]
        wait.until(lambda d: d.execute_async_script("""
            const p=arguments[0], done=arguments[arguments.length-1];
            Promise.all([
              browser.permissions.contains({origins:[p]}),
              browser.scripting.getRegisteredContentScripts(),
              browser.storage.local.get('trackedSiteIntent'),
            ]).then(([grant,scripts,stores])=>done([
              grant,scripts.some(s=>s.id===p),(stores.trackedSiteIntent??[]).includes(p),
            ]));
        """, pattern) == want)
        if not allow:
            wait.until(lambda d: "Permission denied for that site." in d.find_element(By.TAG_NAME, "body").text)

    def write_installed_policy_receipt(scope, *, delivery_receipts=0, **assertions):
        if not archive:
            return
        verify_served_package(driver, package_stamp["files"])
        assert verify_archive(archive, package_stamp, package_proof["sha"]) == package_proof
        destination = os.environ.get("E2_FIREFOX_RELEASE_REPORT")
        if destination:
            with Path(destination).open("x") as report:
                json.dump({
                    "schema": 1, "status": "PASS", "scope": scope,
                    **package_proof, "browserVersion": driver.capabilities["browserVersion"],
                    **assertions, "queueRows": 0, "deliveryReceipts": delivery_receipts,
                }, report, indent=2)
                report.write("\n")

    if library_history_retire:
        from firefox_library_history_retire import run
        result = run(driver, wait, navigate)
        write_installed_policy_receipt("exact-firefox-zip-synthetic-library-history-retirement", **result)
        print(f"PASS installed Firefox {driver.capabilities['browserVersion']} library-history-retire: "
              "real History clear retired captured-only titles, links and stale save; "
              "saved personal details and both drafts were preserved without granting access or creating a job")
        raise SystemExit(0)

    if alternate_resume_journey:
        from firefox_alternate_resume import run
        result = run(driver, wait, navigate)
        write_installed_policy_receipt("exact-firefox-zip-synthetic-alternate-resume", **result)
        print(f"PASS installed Firefox {driver.capabilities['browserVersion']} alternate-resume-cross-tab: "
              "matching-kind checkpoint only; real other-tab deletion retired a loaded source and timestamp, "
              "kept the explicit sanitized mapping, and did not navigate or request host access")
        raise SystemExit(0)

    if structured_journal:
        from firefox_structured_journal import run
        result = run(driver, wait, navigate, decide_native_host_prompt)
        write_installed_policy_receipt("exact-firefox-zip-local-structured-fallback", **result)
        print(f"PASS installed Firefox {driver.capabilities['browserVersion']} structured-journal: "
              "revised video and reading controls, real local Journal entries, clean SPA gaps and revoke")
        raise SystemExit(0)

    if custom_audio:
        from firefox_custom_audio import run
        result = run(driver, wait, navigate, decide_native_host_prompt, fallback=fallback_audio)
        if fallback_audio:
            write_installed_policy_receipt("exact-firefox-zip-local-audio-fallback", **result)
            print(f"PASS installed Firefox {driver.capabilities['browserVersion']} audio-fallback: "
                  "exact reviewed page only, no custom overrides or provider routing, "
                  "native revoke removes the rule and regrant does not restore it")
            raise SystemExit(0)
        write_installed_policy_receipt("exact-firefox-zip-local-custom-audio", **result)
        print(f"PASS installed Firefox {driver.capabilities['browserVersion']} custom-audio: "
              "native deny/allow, competing edit kept, stale draft preserved and freshly previewed, "
              "real playback, Journal-only observation, query rejection and native revoke")
        raise SystemExit(0)

    if pdf_visibility:
        from firefox_pdf_visibility import run
        baseline = os.environ.get("E2_EXPECT_HIDDEN_PDF_PAGE") == "1"
        run(driver, wait, navigate, decide_native_host_prompt, expect_hidden_bug=baseline)
        if baseline:
            if archive:
                verify_served_package(driver, package_stamp["files"])
            print(f"RED installed Firefox {driver.capabilities['browserVersion']} pdf-visibility: "
                  "invisible preloaded page 2 displaced the currently visible page 1")
        else:
            write_installed_policy_receipt(
                "exact-firefox-zip-synthetic-web-pdf", hiddenAndClippedPagesExcluded=True,
                equalSpreadHeld=True, sameRecordAdvanced=True, nativeJournalDelete=True,
                pdfBodyStored=False, ordinaryHistoryRows=0,
            )
            print(f"PASS installed Firefox {driver.capabilities['browserVersion']} pdf-visibility: "
                  "hidden and clipped buffers excluded, equal spread held, visible page continued the same record, "
                  "Journal removal worked; zero PDF body storage, ordinary History or delivery")
        raise SystemExit(0)

    if private_capture:
        from firefox_private_capture import run
        baseline = os.environ.get("E2_EXPECT_LEGACY_PRIVATE_CAPTURE") == "1"
        run(driver, wait, navigate, decide_native_host_prompt, ADDON, expect_legacy=baseline)
        if baseline:
            if archive:
                verify_served_package(driver, package_stamp["files"])
            print(f"RED installed Firefox {driver.capabilities['browserVersion']} private-capture: "
                  "browser-native Allow in Private Windows admitted a private fixture to shared History")
        else:
            write_installed_policy_receipt(
                "exact-firefox-zip-synthetic-private-window", nativePrivatePermissionUnavailable=True,
                regularCapturePreserved=True, privateMediaActuallyPlayed=True,
                privateHistoryRows=0, privateSessionRows=0,
            )
            print(f"PASS installed Firefox {driver.capabilities['browserVersion']} private-capture: "
                  "native Add-ons Manager disallows private use; regular capture preserved; "
                  "same-origin private playback persisted no history, sessions, queue, or receipts")
        raise SystemExit(0)

    if os.environ.get("E2_JOURNEY") == "custom-site-scope":
        host = "permission-scope-" + "a" * 42 + "." + "b" * 41 + ".invalid"
        pattern = f"https://{host}/*"
        other_scheme = f"http://{host}/*"
        address = f"https://{host}:8443/private/episode?secret=local-fixture"
        navigate("/options.html#sites")

        def scoped_state():
            return driver.execute_async_script("""
                const done=arguments[arguments.length-1];
                Promise.all([browser.permissions.getAll(), browser.scripting.getRegisteredContentScripts(),
                  browser.storage.local.get('trackedSiteIntent')]).then(([grants,scripts,stores])=>done({
                    grants:grants.origins.sort(),
                    registrations:scripts.map(s=>s.id).sort(),
                    intent:(stores.trackedSiteIntent??[]).sort(),
                  }),()=>done(null));
            """)

        def expected_scopes(patterns):
            return {name: sorted(patterns) for name in ("grants", "registrations", "intent")}

        # Chromium and Firefox both fit their 320px-minimum Settings layout.
        # Firefox's actual desktop window has a larger minimum, so give the
        # real installed options document its own narrow same-extension frame.
        narrow = driver.execute_script("""
            const frame = document.createElement('iframe');
            frame.src = location.href;
            frame.title = 'Narrow options fixture';
            frame.style.cssText = 'width:320px;height:600px;border:0;display:block';
            document.body.prepend(frame);
            return frame;
        """)
        driver.switch_to.frame(narrow)
        wait.until(lambda d: d.find_element(By.ID, "custom-site-address").is_enabled())
        layout = driver.execute_script("""
            const label = document.querySelector('label[for=custom-site-address]');
            const form = document.querySelector('form.custom-site-form');
            const input = document.querySelector('#custom-site-address');
            const button = form.querySelector('button[type=submit]');
            const right = Math.max(input.getBoundingClientRect().right, button.getBoundingClientRect().right);
            return { width:innerWidth, scroll:document.documentElement.scrollWidth,
                right:Math.round(right), label:label.textContent.trim(), name:input.labels.length };
        """)
        assert layout["width"] == 320 and layout["scroll"] <= 320 and layout["right"] <= 320, layout
        assert layout["label"] == "Website address" and layout["name"] == 1
        site_filter = driver.find_element(By.CSS_SELECTOR, "input[aria-label='Filter preloaded sites']")
        assert driver.execute_script("return arguments[0].getBoundingClientRect().top >= innerHeight",
                                     site_filter), "The narrow fixture must initially need to scroll to find the catalog"
        assert scoped_state() == expected_scopes([])
        shortcuts = driver.find_elements(By.XPATH, "//button[normalize-space()='Find a supported site']")
        assert len(shortcuts) == 1, "The initial narrow screen has no direct keyboard action for finding supported sites"
        button = shortcuts[0]
        assert driver.execute_script("""
            const r=arguments[0].getBoundingClientRect();
            return r.top>=0 && r.bottom<=innerHeight;
        """, button), "The shortcut itself is not visible in the initial narrow screen"
        button.send_keys(Keys.ENTER)
        wait.until(lambda d: d.execute_script("""
            const input=arguments[0], r=input.getBoundingClientRect();
            return document.activeElement===input && r.top>=0 && r.bottom<=innerHeight;
        """, site_filter), "Keyboard activation did not reveal and focus the existing catalog filter")
        assert driver.execute_script("return location.hash") == "#sites"
        driver.switch_to.active_element.send_keys("Vimeo")
        wait.until(lambda d: d.find_elements(By.XPATH, "//span[normalize-space()='Vimeo']"))
        assert not driver.find_elements(By.XPATH, "//span[normalize-space()='YouTube']")
        assert "Allow access to" not in driver.find_element(By.TAG_NAME, "body").text
        assert scoped_state() == expected_scopes([])
        driver.switch_to.default_content()
        driver.execute_script("arguments[0].remove()", narrow)

        field = wait.until(lambda d: next((el for el in d.find_elements(By.ID, "custom-site-address")
            if el.is_enabled()), False))
        field.send_keys("https://", Keys.ENTER)
        error = wait.until(lambda d: d.find_element(By.ID, "custom-site-error"))
        assert error.get_attribute("role") == "alert"
        assert field.get_attribute("aria-invalid") == "true"
        assert "custom-site-error" in field.get_attribute("aria-describedby").split()
        field.clear()
        field.send_keys(address)
        preview = wait.until(lambda d: d.find_element(By.CSS_SELECTOR, "#custom-site-preview code"))
        assert preview.text == pattern
        assert field.get_attribute("aria-invalid") in (None, "false")
        assert set(field.get_attribute("aria-describedby").split()) == {"custom-site-scope", "custom-site-preview"}
        assert not driver.find_elements(By.ID, "custom-site-error")
        assert not driver.execute_async_script("""
            const done=arguments[arguments.length-1];
            browser.permissions.contains({origins:[arguments[0]]}).then(done);
        """, pattern)
        decide_native_host_prompt(pattern, allow=False, custom_form=True)
        assert field.get_property("value") == address
        assert field.get_attribute("aria-invalid") in (None, "false")
        decide_native_host_prompt(pattern, allow=True, custom_form=True)
        # Durable consent can commit before Svelte finishes the form transaction.
        wait.until(lambda d: field.is_enabled() and field.get_property("value") == ""
                   and not d.find_elements(By.ID, "custom-site-preview"),
                   "Custom site form did not finish after native Allow")
        assert not driver.find_elements(By.ID, "custom-site-error")
        assert scoped_state() == expected_scopes([pattern])
        field.send_keys(f"http://{host}/separate-scope")
        assert wait.until(lambda d: d.find_element(By.CSS_SELECTOR, "#custom-site-preview code")).text == other_scheme
        decide_native_host_prompt(other_scheme, allow=True, custom_form=True)
        wait.until(lambda d: field.is_enabled() and not field.get_property("value"))
        assert scoped_state() == expected_scopes([pattern, other_scheme])

        manage = wait.until(lambda d: d.find_element(By.XPATH,
            "//button[normalize-space()='Manage tracked sites (2)']"))
        manage.send_keys(Keys.ENTER)
        def scope_row(p):
            return wait.until(lambda d: d.find_element(By.XPATH, "//li[span[@title=" + json.dumps(p) + "]]"))
        def scope_control(p):
            return scope_row(p).find_element(By.XPATH, ".//button[normalize-space()='Revoke']")

        driver.set_window_size(640, 900)
        driver.set_context("chrome")
        try:
            driver.execute_script("ZoomManager.setZoomForBrowser(gBrowser.selectedBrowser, 2);")
        finally:
            driver.set_context("content")
        wait.until(lambda d: d.execute_script("return innerWidth===320"))
        catalog = driver.execute_script("""
            const lines=(element)=>{
              const range=new Range();
              range.selectNodeContents(element);
              return [...range.getClientRects()].filter(rect=>rect.width>0).length;
            };
            const groups=[...document.querySelectorAll('.group-toggle')];
            const webtoons=groups.find(e=>e.querySelector('span')?.textContent.trim()==='Webtoons');
            return {webtoons:webtoons&&lines(webtoons.querySelector('span')),
              counts:groups.map(e=>lines(e.querySelector('.muted')))};
        """)
        assert catalog["webtoons"] == 1 and len(catalog["counts"]) == 6 and all(
            count == 1 for count in catalog["counts"]
        ), ("A narrow first-use catalog split a category or permission count", catalog)
        directory = os.environ.get("E2_FIREFOX_SITE_VISUAL_DIR")
        if directory:
            driver.save_full_page_screenshot(str(Path(directory) / "tracked-scopes-320.png"))
        for p in (pattern, other_scheme):
            name = scope_row(p).find_element(By.CSS_SELECTOR, "span[title]")
            assert name.text == p, ("Tracked scopes are indistinguishable by visible text", name.text, p)
            assert scope_control(p).accessible_name == "Revoke " + p
            geometry = driver.execute_script("""
                const [scope,control]=arguments, client=document.documentElement.clientWidth;
                return {viewport:innerWidth,content:document.documentElement.scrollWidth,
                  client,scopeWidth:scope.clientWidth,scopeScroll:scope.scrollWidth,
                  edge:Math.max(scope.getBoundingClientRect().right,control.getBoundingClientRect().right)};
            """, name, scope_control(p))
            assert geometry["viewport"] == 320 and geometry["content"] <= geometry["client"] + 1, geometry
            assert geometry["edge"] <= geometry["client"] + 1, geometry
            assert geometry["scopeScroll"] <= geometry["scopeWidth"] + 1, geometry

        scope_control(other_scheme).send_keys(Keys.ENTER)
        wait.until(lambda d: scoped_state() == expected_scopes([pattern]),
                   "Revoking HTTP also changed HTTPS or left HTTP authorized")
        wait.until(lambda d: d.switch_to.active_element.text in ("Hide tracked sites (1)", "Manage tracked sites (1)"))
        scope_control(pattern).send_keys(Keys.ENTER)
        wait.until(lambda d: scoped_state() == expected_scopes([]),
                   "Final Revoke left a grant, registration or tracking intent")
        wait.until(lambda d: "No sites tracked yet." in d.find_element(By.TAG_NAME, "body").text)
        wait.until(lambda d: d.switch_to.active_element.get_attribute("id") == "custom-site-address")
        if archive:
            verify_served_package(driver, package_stamp["files"])
            assert verify_archive(archive, package_stamp, package_proof["sha"]) == package_proof
            print(json.dumps({**package_proof, "browserVersion":driver.capabilities["browserVersion"],
                "nativeDenyAndBothAllows":True,"sameHostnameSchemesReadable":True,
                "cssViewport":320,"catalogCountsDidNotSplit":True,"httpRevokeKeptHttps":True,"safeFocusAfterRevoke":True,
                "narrowCatalogShortcutFocusedFilter":True,"catalogNavigationGrantedNothing":True,
                "finalGrants":0,"finalRegistrations":0,"finalTrackingIntent":0}))
        print(f"PASS installed Firefox {driver.capabilities['browserVersion']} custom-site-scope: "
              "320px installed options; keyboard shortcut revealed the catalog without consent; "
              "exact whole-host preview, native Deny and two Allows; "
              "distinct readable HTTP and HTTPS scopes on one host, isolated keyboard revoke, "
              "safe focus after each removal and no remaining grant, registration or intent")
        raise SystemExit(0)

    if playback_journey:
        missing_identity_defect = os.environ.get("EXPECT_NO_PLAYBACK_DOCUMENT") == "1"
        expect_legacy = os.environ.get("EXPECT_LEGACY_DOCUMENT_IDENTITY") == "1"
        assert not (missing_identity_defect and expect_legacy)
        from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
        from threading import Thread


        import subprocess
        import tempfile

        with tempfile.TemporaryDirectory(prefix="omni-bfcache-video-") as scratch:
            clip=Path(scratch)/"silent.webm"
            subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-f", "lavfi",
                            "-i", "color=c=teal:s=160x90:r=5", "-t", "80", "-an",
                            "-c:v", "libvpx-vp9", str(clip)], check=True, timeout=25)
            clip=clip.read_bytes()

            class Page(BaseHTTPRequestHandler):
                def do_GET(self):
                    if self.path=='/fixture.webm':
                        html,kind=clip,'video/webm'
                    elif self.path in ('/a','/b','/after-revoke'):
                        title={'/a':'Cache fixture alpha','/b':'Cache fixture beta',
                               '/after-revoke':'Must not capture after revoke'}[self.path]
                        wrap_start = '<section id="fixture-player">' if toast_gestures else ''
                        wrap_end = ("""<button id="enter-fullscreen" onclick="document.getElementById('fixture-player').requestFullscreen()">Enter full screen</button>
                           <button id="exit-fullscreen" onclick="document.exitFullscreen()">Exit full screen</button></section>""" if toast_gestures else '')
                        html=f"""<!doctype html><title>{title}</title><meta property="og:title" content="{title}">
                           {wrap_start}<video width="480" height="270" muted controls src="/fixture.webm"></video>
                           <button id="play" onclick="document.querySelector('video').play()">Play</button>
                           <button id="pause" onclick="document.querySelector('video').pause()">Pause</button>
                           {wrap_end}<script>
                             window.fixture={{marker:crypto.randomUUID(),persisted:null}};
                             addEventListener('pageshow',e=>window.fixture.persisted=e.persisted);
                           </script>""".encode()
                        kind='text/html'
                    else:
                        self.send_error(404)
                        return
                    self.send_response(200)
                    self.send_header('Content-Type',kind)
                    self.send_header('Content-Length',str(len(html)))
                    self.send_header('Cache-Control','private, max-age=360')
                    self.end_headers()
                    self.wfile.write(html)
                def log_message(self,*args): pass

            with ThreadingHTTPServer(('127.0.0.1',0),Page) as server:
                Thread(target=server.serve_forever,daemon=True).start()
                origin=f'http://127.0.0.1:{server.server_port}'
                if not archive:
                    navigate("/options.html#history")
                opt=driver.current_window_handle
                # The silent fixture requires a foreground player. Polling its ledger
                # must not repeatedly activate the extension options tab.
                probe = MainRealm(driver, "/options.html#history") if legacy_bfcache else None
                grant_diagnostics = {}
                driver.switch_to.new_window("tab")
                target=driver.current_window_handle
                native=FirefoxPlaybackNative(driver, ADDON)
                trace_active=False

                def observe_grant_page():
                    realm = MainRealm(driver, "#sites")
                    grant_diagnostics["realm"] = realm
                    watch_open_tab_outcomes(realm)

                def diagnose_playback_failure():
                    page=driver.execute_script("""
                        const v=document.querySelector('video');
                        const growth=v?.currentTime;
                        return {focused:document.hasFocus(),visible:!document.hidden,
                          validFixture:location.origin===arguments[0] && ['/a','/b'].includes(location.pathname),
                          rendered:v?.checkVisibility({opacityProperty:true,
                            visibilityProperty:true,contentVisibilityAuto:true})===true,
                          decoded:Boolean(v&&!v.paused&&!v.seeking&&v.readyState>=3&&growth>0.4),
                          finiteDuration:Number.isFinite(v?.duration)};
                    """,origin)
                    driver.switch_to.window(opt)
                    try:
                        scope=driver.execute_async_script("""
                          const pattern=arguments[0],done=arguments[arguments.length-1];
                          Promise.all([browser.permissions.contains({origins:[pattern]}),
                            browser.scripting.getRegisteredContentScripts(),
                            browser.storage.local.get('trackedSiteIntent')]).then(([granted,scripts,stores])=>{
                              const matches=scripts.filter(s=>s.id===pattern);
                              const s=matches[0];
                              done({granted,intent:(stores.trackedSiteIntent??[]).includes(pattern),
                                registered:matches.length===1, exactScope:s?.matches?.length===1 &&
                                  s.matches[0]===pattern, expectedScript:s?.js?.length===1 &&
                                  (s.js[0]==='content-scripts/scrobbler.js' || s.js[0]==='/content-scripts/scrobbler.js')});
                            },()=>done(null));
                        ""","http://127.0.0.1/*")
                        isolated_probe = None
                        if expect_legacy and page["validFixture"] and scope and scope["granted"]:
                            # This runs only after the genuine first-play test has already failed.
                            # No content script replay and no writes; distinguish an inability to
                            # enter the authorized top-frame realm from a missing installed entrypoint.
                            isolated_probe=driver.execute_async_script("""
                                const [origin,done] = arguments;
                                (async()=>{
                                  const scope='http://127.0.0.1/*';
                                  const tabs=(await browser.tabs.query({url:[scope]}))
                                    .filter(t=>!t.incognito && [origin+'/a',origin+'/b'].includes(t.url));
                                  if (tabs.length!==1 || !Number.isInteger(tabs[0].id))
                                    return {outcome:'ambiguous-fixture-tab'};
                                  if (!(await browser.permissions.contains({origins:[scope]})))
                                    return {outcome:'grant-unavailable'};
                                  try {
                                    const [response]=await browser.scripting.executeScript({
                                      target:{tabId:tabs[0].id,frameIds:[0]},
                                      func:(expected)=>({
                                        fixtureDocument:location.href===expected,
                                        started:Boolean(globalThis.__omniscrobbler_started__),
                                      }),
                                      args:[tabs[0].url],
                                    });
                                    if (!response?.result?.fixtureDocument || response.frameId!==0)
                                      return {outcome:'no-exact-realm'};
                                    return {outcome:'isolated-realm-available',
                                      contentStarted:response.result.started};
                                  } catch (error) {
                                    const text=error?.message??'';
                                    return {outcome:/missing host permission|cannot access/i.test(text)
                                      ? 'host-permission-rejected' : 'native-injection-rejected'};
                                  }
                                })().then(done,()=>done({outcome:'native-probe-unavailable'}));
                            """,origin)
                    finally:
                        driver.switch_to.window(target)
                    open_tab = None
                    grant_probe = grant_diagnostics.get("realm")
                    if grant_probe is not None:
                        try:
                            open_tab = read_open_tab_outcomes(grant_probe)
                        except Exception:
                            # A late or unavailable BiDi transcript cannot hide native evidence.
                            pass
                    return {"schema":1, "status":"FAIL", "scope":"disposable-loopback-only",
                            "browserVersion":driver.capabilities["browserVersion"], "video":page,
                            "site":scope, "activity":native.finish_trace() if trace_active else None,
                            "openTabOutcomes":open_tab,
                            "driverFailureTail":sanitized_driver_tail(Path(driver_log)) if driver_log else None,
                            "postFailureIsolatedProbe":isolated_probe,
                            "installedScriptParse":native.parse_installed_content_script(),
                            "backgroundPresent":bool(native.background()["context"]),
                            **(package_proof or {})}

                def snapshot():
                    collect = """
                      (done)=>{
                        const op=indexedDB.open('omniscrobbler-ledger');
                        op.onerror=()=>done(null);
                        op.onsuccess=()=>{
                          const db=op.result, tx=db.transaction(['events','sessions','meta','queue','receipts']);
                          const events=tx.objectStore('events').getAll();
                          const sessions=tx.objectStore('sessions').getAll();
                          const arb=tx.objectStore('meta').get('cs-109:arbitration');
                          const q=tx.objectStore('queue').count(), r=tx.objectStore('receipts').count();
                          tx.oncomplete=()=>{db.close();done({
                            events:events.result,sessions:sessions.result,arb:arb.result??null,q:q.result,r:r.result
                          });};
                          tx.onabort=()=>{db.close();done(null);};
                        };
                      }
                    """
                    if probe is not None:
                        return json.loads(probe.evaluate("new Promise(" + collect + ").then(JSON.stringify)"))
                    driver.switch_to.window(opt)
                    try:
                        return driver.execute_async_script("(" + collect + ")(arguments[0])")
                    finally:
                        driver.switch_to.window(target)

                def play():
                    wait.until(lambda d: d.execute_script(
                      "return document.hasFocus() && document.querySelector('video')?.readyState>=2"))
                    driver.find_element(By.ID,"play").send_keys(Keys.ENTER)
                    wait.until(lambda d: d.execute_script(
                      "return document.hasFocus() && !document.querySelector('video').paused && document.querySelector('video').currentTime>0.4"))
                    driver.execute_script("window.dispatchEvent(new Event('scroll'))")

                try:
                    if archive:
                        trace_active=native.begin_trace()
                    driver.get(origin+'/a')
                    # Observe real playback on an already-open page before first-run consent.
                    # The exact add-on's own priming must start it without reload. Opening B
                    # later still requires Firefox's automatic registered-script injection.
                    play()
                    before_grant=snapshot()
                    assert before_grant and not before_grant['events'] and not before_grant['sessions']
                    assert not before_grant['arb'] and before_grant['q']==before_grant['r']==0
                    same_initial=driver.execute_script("return window.fixture.marker")
                    decide_native_host_prompt("http://127.0.0.1/*", allow=True,
                                              observe_grant_page=observe_grant_page if legacy_bfcache else None)
                    driver.switch_to.window(target)
                    assert driver.execute_script("return window.fixture.marker")==same_initial
                    play()
                    first=wait_for_capture(wait.until,snapshot,1,"first-play-on-open-tab")
                    grant_probe = grant_diagnostics.get("realm")
                    open_tab = read_open_tab_outcomes(grant_probe) if grant_probe is not None else None
                    if open_tab is not None:
                        assert open_tab["attempt"] >= 1 and open_tab["tab-matched"] >= 1
                        assert open_tab["injection-attempt"] >= 1
                    first_marker=driver.execute_script("return window.fixture.marker")
                    a=first['arb']['sessions'][0]['observation']['documentId']
                    a_document=next(row for row in first['sessions'] if row['occurrenceId']==first['events'][0]['id']).get('nativeVideoDocument')
                    if missing_identity_defect:
                        assert a_document is None
                    elif expect_legacy:
                        assert a_document and a_document.startswith('legacy:') and len(a_document)==39
                    else:
                        assert a_document and not a_document.startswith('legacy:')
                    assert first['events'][0]['state']['url']==origin+'/a'
                    if toast_gestures:
                        from firefox_toast_gestures import prove_fullscreen_toast
                        metrics = prove_fullscreen_toast(driver, wait, snapshot, first, first_marker)
                        driver.switch_to.window(opt)
                        verify_served_package(driver, package_stamp["files"])
                        assert verify_archive(archive, package_stamp, package_proof["sha"]) == package_proof
                        with Path(os.environ["E2_FIREFOX_RELEASE_REPORT"]).open("x") as out:
                            json.dump({"schema":1, "status":"PASS",
                                "scope":"exact-firefox-zip-synthetic-fullscreen-toast-gestures",
                                **package_proof, "browserVersion":driver.capabilities["browserVersion"],
                                "nativeAllow":True, "noCaptureBeforeConsent":True, **metrics},out,indent=2)
                            out.write("\n")
                        print("PASS exact Firefox installed fullscreen notice accepted trusted keyboard and pointer review")
                        raise SystemExit(0)
                    if background_restart:
                        driver.find_element(By.ID,"pause").send_keys(Keys.ENTER)
                        wait.until(lambda d: d.execute_script("return document.querySelector('video').paused"))
                        def paused_checkpoint(current):
                            row=snapshot()
                            assert row and row['q']==row['r']==0
                            assert len(row['events'])==1
                            event=row['events'][0]
                            assert event['id']==first['events'][0]['id']
                            return event if event['state']['paused'] and event['state']['position']>current else False

                        initial_position=first['events'][0]['state']['position']
                        wait.until(lambda d: paused_checkpoint(initial_position-0.001), "Pause did not checkpoint")
                        stopped_at=driver.execute_script("return document.querySelector('video').currentTime")
                        context_before=native.background()["context"]
                        assert context_before, "No running native background context before restart"
                        assert native.unload_background() and not native.background()["context"], (
                            "Native Firefox event page did not stop"
                        )
                        play()
                        resumed=wait_for_capture(wait.until,snapshot,1,"native-background-restart",
                                                 different_from=a)
                        context_after=native.background()["context"]
                        assert context_after and context_after!=context_before
                        assert driver.execute_script("return window.fixture.marker")==first_marker
                        previous=resumed['events'][0]
                        assert previous['id']==first['events'][0]['id']
                        # Routine playing checkpoints are throttled. A real pause flushes the latest
                        # observed position without waiting for the 15-second playing-write budget.
                        wait.until(lambda d: d.execute_script(
                            "const v=document.querySelector('video');return !v.paused&&v.currentTime>arguments[0]+1;",
                            stopped_at), "Original video did not advance after native unload")
                        driver.find_element(By.ID,"pause").send_keys(Keys.ENTER)
                        saved=wait.until(lambda d: paused_checkpoint(stopped_at), "Resumed pause did not checkpoint")
                        assert saved['id']==previous['id']
                        after=snapshot()
                        assert next(row.get('nativeVideoDocument') for row in after['sessions']
                                    if row['occurrenceId']==saved['id'])==a_document

                        # Real native grants establish two independent source scopes. Remove HTTP
                        # outside Settings, then let the browser regrant it without an
                        # explicit tracking grant. This must not revive an interrupted resolution.
                        lost_scope = "http://127.0.0.1/*"
                        retained_scope = "https://127.0.0.1/*"
                        decide_native_host_prompt(retained_scope, allow=True)
                        driver.switch_to.window(opt)

                        def tracking_snapshot(d):
                            return d.execute_async_script("""
                              const [lost,kept,done]=arguments;
                              Promise.all([browser.permissions.contains({origins:[lost]}),
                                browser.permissions.contains({origins:[kept]}),
                                browser.scripting.getRegisteredContentScripts(),
                                browser.storage.local.get(['trackedSiteIntent','siteAccessRecovery'])])
                              .then(([grant,peer,scripts,stored])=>done({
                                grant,peer,registered:scripts.map(x=>x.id).sort(),
                                tracked:(stored.trackedSiteIntent??[]).slice().sort(),
                                recoverable:(stored.siteAccessRecovery??[]).includes(lost)
                              }),()=>done(null));
                            """, lost_scope, retained_scope)

                        assert driver.execute_async_script("""
                          const [source,done]=arguments;
                          browser.permissions.remove({origins:[source]}).then(done);
                        """, lost_scope) is True
                        denied_site = {"grant":False,"peer":True,"registered":[retained_scope],
                                       "tracked":[retained_scope],"recoverable":True}
                        wait.until(lambda d: tracking_snapshot(d) == denied_site)
                        grant_fixture_permission(lost_scope)
                        untracked_grant = {**denied_site, "grant":True}
                        wait.until(lambda d: tracking_snapshot(d) == untracked_grant)

                        # No real service or delivery consent: the reserved endpoint is ungranted,
                        # the proxy rejects external requests and all fixture jobs have five minutes
                        # of undo time. A hypothetical regression can create a local job only.
                        blocked_destination = "https://never-send-restart.invalid/*"
                        assert driver.execute_async_script("""
                          const [scope,done]=arguments;
                          (async()=>{
                            if(await browser.permissions.contains({origins:[scope]}))return false;
                            const permissions=await browser.permissions.getAll();
                            if(permissions.data_collection?.length)return false;
                            const original=(await browser.storage.local.get('settings')).settings??{};
                            await browser.storage.local.set({
                              'backends:webhook':{url:'https://never-send-restart.invalid/hook'},
                              settings:{...original,undoWindowSeconds:300},
                            });
                            return true;
                          })().then(done,()=>done(false));
                        """, blocked_destination)

                        def wake_for_read():
                            return driver.execute_async_script("""
                              const done=arguments[arguments.length-1];
                              browser.runtime.sendMessage({type:'triage-list'}).then(
                                value=>done(!!value),()=>done(false));
                            """)

                        assert wake_for_read()
                        previous_worker = native.background()["context"]
                        assert previous_worker and native.unload_background() and not native.background()["context"]
                        # A granted peer without a native script must be repaired before startup
                        # decides whether its captured item can safely resume.
                        assert driver.execute_async_script("""
                          const [source,done]=arguments;
                          browser.scripting.unregisterContentScripts({ids:[source]}).then(
                            async()=>done(!(await browser.scripting.getRegisteredContentScripts())
                              .some(script=>script.id===source)),()=>done(false));
                        """, retained_scope)
                        assert tracking_snapshot(driver) == {**untracked_grant, "registered":[]}

                        # Reproduce the durable boundary after capture committed but before its resolver
                        # ran. Synthetic pending rows are deliberate, not claimed as real completed
                        # playback. The original observed History row above is a genuine capture.
                        assert driver.execute_async_script("""
                          const [origin,done]=arguments;
                          const open=indexedDB.open('omniscrobbler-ledger');
                          open.onerror=()=>done(false);
                          open.onsuccess=()=>{
                            const db=open.result, tx=db.transaction('events','readwrite');
                            const at=Date.now(), store=tx.objectStore('events');
                            for(const [id,url] of [
                              ['restart-no-longer-tracked',origin+'/after-revoke'],
                              ['restart-still-tracked','https://127.0.0.1/offline-fixture'],
                            ])store.add({
                              id,createdAt:at,status:'pending',attempts:0,delivered:{},
                              resolutionPending:true,destinationIds:['webhook'],
                              state:{connectorId:'generic-video',kind:'movie',rawTitle:id,
                                progress:.91,paused:true,url,capturedAt:at}
                            });
                            tx.oncomplete=()=>{db.close();done(true);};
                            tx.onabort=()=>{db.close();done(false);};
                          };
                        """, origin)
                        assert not native.background()["context"], "Fixture setup itself woke the background"
                        assert wake_for_read(), "A real read did not wake the native worker"
                        assert native.background()["context"] not in (None, previous_worker)
                        wait.until(lambda d: tracking_snapshot(d)==untracked_grant,
                                   "Restart inferred tracking intent from incidental browser access")

                        def completion_snapshot():
                            return driver.execute_async_script("""
                              const done=arguments[arguments.length-1];
                              const open=indexedDB.open('omniscrobbler-ledger');
                              open.onerror=()=>done(null);
                              open.onsuccess=()=>{
                                const db=open.result, tx=db.transaction(['events','queue','receipts']);
                                const events=tx.objectStore('events').getAll(),
                                  queue=tx.objectStore('queue').getAll(),
                                  receipts=tx.objectStore('receipts').count();
                                tx.oncomplete=()=>{db.close();done({
                                  events:events.result,queue:queue.result,receipts:receipts.result,
                                });};
                                tx.onabort=()=>{db.close();done(null);};
                              };
                            """)

                        def recovered_rows(d):
                            snapshot = completion_snapshot()
                            if not snapshot or len(snapshot["events"])!=3:
                                return False
                            return snapshot if all(not event.get("resolutionPending")
                                                   for event in snapshot["events"]) else False
                        recovered = wait.until(recovered_rows, "Startup did not settle the two pending captures")
                        events = {row["id"]:row for row in recovered["events"]}
                        revoked_row = events["restart-no-longer-tracked"]
                        assert revoked_row["status"]=="pending" and not revoked_row.get("destinationIds"), (
                            "Revoked source silently became deliverable after native restart: " +
                            revoked_row["status"]
                        )
                        assert events["restart-still-tracked"]["status"]=="queued", (
                            "The independently tracked control did not recover"
                        )
                        assert len(recovered["queue"])==1 and recovered["queue"][0]["eventId"]=="restart-still-tracked"
                        assert recovered["queue"][0]["attempts"]==0 and recovered["receipts"]==0
                        assert events[saved["id"]]==saved, "Revocation changed original accepted History"

                        driver.switch_to.window(target)
                        assert driver.execute_script("return window.fixture.marker")==first_marker
                        play()
                        last=driver.execute_script("return document.querySelector('video').currentTime")
                        wait.until(lambda d: d.execute_script("""
                          return document.querySelector('video').currentTime>arguments[0]+1;
                        """,last))
                        driver.find_element(By.ID,"pause").send_keys(Keys.ENTER)
                        wait.until(lambda d: d.execute_script("return document.querySelector('video').paused"))
                        driver.switch_to.window(opt)
                        assert completion_snapshot()==recovered, "Regranted but untracked playback changed the ledger"
                        assert tracking_snapshot(driver)==untracked_grant
                        if archive:
                            driver.switch_to.window(opt)
                            verify_served_package(driver,package_stamp["files"])
                            assert verify_archive(archive,package_stamp,package_proof["sha"])==package_proof
                            with Path(os.environ["E2_FIREFOX_RELEASE_REPORT"]).open("x") as out:
                                json.dump({"schema":1, "status":"PASS",
                                    "scope":"exact-firefox-zip-synthetic-background-restart",
                                    **package_proof, "browserVersion":driver.capabilities["browserVersion"],
                                    "nativeAllow":True, "noCaptureBeforeConsent":True,
                                    "sameDocumentAfterConsent":True, "nativeBackgroundStopped":True,
                                    "differentBackgroundContext":True, "samePlayerDocument":True,
                                    "sameOccurrenceAdvanced":True, "originalPlaybackQueueRows":resumed['q'],
                                    "nativeSourceRevoked":True,"incidentalRegrantNotTracked":True,
                                    "secondBackgroundContextReplaced":True,"revokedPendingKeptLocal":True,
                                    "retainedSiteRegistrationRepaired":True,
                                    "attachedPlaybackDidNotResumeTracking":True,"originalHistoryUnchanged":True,
                                    "authorizedFixtureQueueRows":len(recovered["queue"]),
                                    "syntheticDeliveryAttempts":recovered["queue"][0]["attempts"],
                                    "deliveryReceipts":recovered["receipts"]},out,indent=2)
                                out.write("\n")
                        print(f"PASS installed Firefox {driver.capabilities['browserVersion']} "
                              "video-background-restart: approved playback resumed in the original document; "
                              "after permission withdrawal and incidental regrant, a second real restart kept "
                              "revoked pending History local, queued only the independently tracked synthetic "
                              "control, left old History unchanged and produced zero delivery attempts or receipts")
                        raise SystemExit(0)
                    driver.find_element(By.ID,"pause").send_keys(Keys.ENTER)
                    wait.until(lambda d: d.execute_script("return document.querySelector('video').paused"))
                    driver.get(origin+'/b')
                    play()
                    second=wait_for_capture(wait.until,snapshot,2,"second-play")
                    b=second['arb']['sessions'][0]['observation']['documentId']
                    b_marker=driver.execute_script("return window.fixture.marker")
                    b_document=next(row.get('nativeVideoDocument') for row in second['sessions']
                                    if row['url']==origin+'/b')
                    if missing_identity_defect:
                        assert b_document is None
                    else:
                        assert b_document and b_document!=a_document
                    if expect_legacy:
                        assert b_document.startswith('legacy:') and len(b_document)==39
                    assert a!=b and a in second['arb']['sessions'][0]['superseded']
                    driver.find_element(By.ID,"pause").send_keys(Keys.ENTER)
                    wait.until(lambda d: d.execute_script("return document.querySelector('video').paused"))
                    driver.back()
                    wait.until(lambda d: d.current_url==origin+'/a')
                    witness=wait.until(lambda d:d.execute_script("return window.fixture?.persisted!==null ? window.fixture : null"))
                    assert witness=={'marker':first_marker,'persisted':True},f"native BFCache unavailable: {witness!r}"
                    play()
                    at=driver.execute_script("return document.querySelector('video').currentTime")
                    while True:
                        result=driver.execute_script("""
                          const e=document.querySelector('video');
                          window.dispatchEvent(new Event('scroll'));
                          return {at:e.currentTime,playing:!e.paused,focus:document.hasFocus()};
                        """)
                        assert result['playing'] and result['focus']
                        if result['at']>at+1.2: break
                        wait.until(lambda d:d.execute_script("return document.querySelector('video').currentTime>arguments[0]",result['at']+0.15))
                    end=wait_for_capture(wait.until,snapshot,3 if missing_identity_defect else 2,
                                         "native-back", different_from=None if missing_identity_defect
                                         else b if os.environ.get("EXPECT_OLD_VIDEO_BFCACHE") != "1" else None)
                    if missing_identity_defect:
                        duplicates=[row for row in end['events'] if row['state']['url']==origin+'/a']
                        assert len(duplicates)==2 and len(end['events'])==3,end
                        assert first['events'][0]['id'] in {row['id'] for row in duplicates}
                        assert end['q']==end['r']==0
                        print(f"RED installed Firefox {driver.capabilities['browserVersion']} video-bfcache "
                              "with native sender ID disabled in the lab build: Back duplicated A")
                        raise SystemExit(0)
                    assert end['q']==end['r']==0 and len(end['events'])==2,end
                    after=end['arb']['sessions'][0]
                    active_a=next(row for row in end['events'] if row['state']['url']==origin+'/a')
                    if os.environ.get("EXPECT_OLD_VIDEO_BFCACHE") == "1":
                        assert after['observation']['documentId']==b and a in after['superseded']
                        assert active_a==first['events'][0], "restored document unexpectedly advanced"
                        print(f"RED installed Firefox {driver.capabilities['browserVersion']} video-bfcache: "
                              "native Back restored playing A, but arbitration stayed on B and A did not advance")
                        raise SystemExit(0)

                    original_a=first['events'][0]['id']
                    assert after['observation']['documentId'] not in (a,b), end
                    assert active_a['id']==original_a and active_a['state']['position']>first['events'][0]['state']['position']
                    assert next(row.get('nativeVideoDocument') for row in end['sessions']
                                if row['occurrenceId']==original_a)==a_document
                    assert next(row for row in end['events'] if row['state']['url']==origin+'/b')['id'] == next(
                        row for row in second['events'] if row['state']['url']==origin+'/b')['id']
                    # Delete the parked B occurrence through the actual History UI, then
                    # restore B with the browser's Forward command. It must stay deleted.
                    driver.find_element(By.ID,"pause").send_keys(Keys.ENTER)
                    wait.until(lambda d: d.execute_script("return document.querySelector('video').paused"))
                    navigate("/options.html#history")
                    button=wait.until(lambda d: d.find_element(By.CSS_SELECTOR, '[aria-label="Delete Cache fixture beta"]'))
                    button.send_keys(Keys.ENTER)
                    wait.until(lambda d: not d.find_elements(By.CSS_SELECTOR, '[aria-label="Delete Cache fixture beta"]'))
                    driver.switch_to.window(target)
                    driver.forward()
                    wait.until(lambda d: d.current_url==origin+'/b')
                    forwarded=wait.until(lambda d:d.execute_script(
                        "return window.fixture?.persisted!==null ? window.fixture : null"))
                    assert forwarded=={'marker':b_marker,'persisted':True},forwarded
                    play()
                    forwarded_epoch=wait_for_capture(wait.until,snapshot,1,"native-forward",
                                                     different_from=after['observation']['documentId'])
                    assert [row['id'] for row in forwarded_epoch['events']]==[original_a]
                    assert forwarded_epoch['q']==forwarded_epoch['r']==0
                    # Revoke the real host through installed Settings while B still plays.
                    # Prior History must not change; a new playable page must not record.
                    navigate("/options.html#sites")
                    manage=wait.until(lambda d: d.find_element(By.XPATH,
                        "//button[normalize-space()='Manage tracked sites (1)']"))
                    manage.send_keys(Keys.ENTER)
                    revoke=wait.until(lambda d: d.find_element(By.XPATH,
                        "//li[span[@title='http://127.0.0.1/*']]/button[normalize-space()='Revoke']"))
                    revoke.send_keys(Keys.ENTER)
                    wait.until(lambda d: d.execute_async_script("""
                        const pattern='http://127.0.0.1/*',done=arguments[arguments.length-1];
                        Promise.all([browser.permissions.contains({origins:[pattern]}),
                          browser.scripting.getRegisteredContentScripts(),
                          browser.storage.local.get('trackedSiteIntent')]).then(([grant,scripts,items])=>
                            done(!grant&&!scripts.some(x=>x.id===pattern)&&
                              !(items.trackedSiteIntent??[]).includes(pattern)),()=>done(false));
                    """),"Revoke did not remove exact host grant, tracking intent and registration")
                    driver.switch_to.window(target)
                    revoked=snapshot()
                    assert revoked and revoked['events']==forwarded_epoch['events']
                    driver.get(origin+'/after-revoke')
                    play()
                    started=driver.execute_script("return document.querySelector('video').currentTime")
                    wait.until(lambda d: d.execute_script("""
                        const video=document.querySelector('video');
                        return !video.paused&&video.currentTime>arguments[0]+1.2;
                    """,started),"The unauthorized video must actually play")
                    driver.find_element(By.ID,"pause").send_keys(Keys.ENTER)
                    wait.until(lambda d: d.execute_script("return document.querySelector('video').paused"))
                    # A real pause gives the content script a checkpoint trigger; poll
                    # the guarded writer rather than taking one immediate snapshot.
                    deadline=time.monotonic()+1.5
                    while True:
                        denied=snapshot()
                        assert denied and denied['events']==revoked['events'], (
                            "Revoked playback changed local History")
                        # Some historical checkpoints may be cleared during revocation;
                        # none can be written or updated by playback after the grant goes.
                        assert all(row in revoked['sessions'] for row in denied['sessions'])
                        assert denied['q']==denied['r']==0
                        if time.monotonic()>=deadline:
                            break
                        time.sleep(0.1)
                    if archive:
                        driver.switch_to.window(opt)
                        verify_served_package(driver, package_stamp["files"])
                        assert verify_archive(archive, package_stamp, package_proof["sha"]) == package_proof
                        receipt = {
                            "schema": 1, "status": "PASS",
                            "scope": "exact-firefox-zip-installed-synthetic-bfcache",
                            **package_proof, "browserVersion": driver.capabilities["browserVersion"],
                            "documentIdentity": "legacy-attested" if expect_legacy else "native",
                            "nativeAllow":True, "noCaptureBeforeConsent":True,
                            "sameDocumentAfterConsent": True, "actualBackRestored": True,
                            "openTabOutcomes":open_tab,
                            "actualForwardRestored": True, "originalOccurrenceRetained": True,
                            "deletedOccurrenceStayedDeleted": True,
                            "nativeHostRevoked": True, "noCaptureAfterRevocation": True,
                            "queueRows": denied["q"], "deliveryReceipts": denied["r"],
                        }
                        with Path(os.environ["E2_FIREFOX_RELEASE_REPORT"]).open("x") as report:
                            json.dump(receipt, report, indent=2)
                            report.write("\n")
                    print(f"PASS installed Firefox {driver.capabilities['browserVersion']} video-bfcache: "
                          "native Allow; actual Back resumed the original History checkpoint, and "
                          "Forward kept the deletion, and Revoke stopped new capture without changing History; "
                          "zero jobs or receipts")
                    raise SystemExit(0)
                except (TimeoutException, AssertionError) as failure:
                    if archive:
                        try:
                            details=diagnose_playback_failure()
                            print(json.dumps(details))
                            output=Path(os.environ["E2_FIREFOX_RELEASE_REPORT"])
                            output.with_suffix(".failure.json").write_text(json.dumps(details,indent=2)+"\n")
                        except Exception as diagnostic_error:
                            failure.add_note("Firefox playback diagnostics unavailable: "+
                                             type(diagnostic_error).__name__)
                    raise
                finally:
                    if trace_active:
                        try:
                            native.finish_trace()
                        except Exception:
                            pass
                    if probe is not None:
                        probe.close()
                    if "realm" in grant_diagnostics:
                        grant_diagnostics["realm"].close()
                    server.shutdown()

    if os.environ.get("E2_JOURNEY") in ("reader-focus", "reader-rendered"):
        from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
        from threading import Thread
        import time

        witness = {}
        path = "/read/chapter-1"

        class FixtureReader(BaseHTTPRequestHandler):
            def do_GET(self):
                address = urlsplit(self.path)
                if address.path == path:
                    payload = b"""<!doctype html><meta charset=utf-8><title>Focus Chapter 1</title>
                      <h1>Focus Chapter 1</h1><section id="chapter-frame"><main id="chapter-content" hidden>
                      <div data-page-current="1" data-page-total="3"></div>
                      <p>Unique local reader text that provides a real visible chapter surface, not a title or a generic landing page. Multiple synthetic pages test reading progress.</p>
                      <p>A second paragraph belongs to the chapter's text, not to navigation.</p>
                      <p>A third paragraph establishes the generic text reader shape in this fixture.</p>
                      </main></section>
                      <script>
                        const chapter=document.querySelector('main'), counter=chapter.querySelector('div');
                        window.readerRendering=(mode)=>{
                          readerPage(1);
                          document.querySelector('#chapter-frame').style.opacity=mode==='opacity'?'0':'';
                          chapter.style.visibility=mode==='visibility'?'hidden':'';
                          chapter.style.transform=mode==='offscreen'?'translateX(200vw)':'';
                          dispatchEvent(new Event('scroll'));
                          const rect=chapter.getBoundingClientRect();
                          return {box:rect.width>0 && rect.height>0,focused:document.hasFocus(),
                            rendered:chapter.checkVisibility({opacityProperty:true,visibilityProperty:true,contentVisibilityAuto:true})};
                        };
                        window.readerPage=(page)=>{ chapter.hidden=false; counter.dataset.pageCurrent=page; };
                        window.readerTicks=(stage,page)=>setTimeout(()=>{
                          readerPage(page);
                          const tick=setInterval(()=>dispatchEvent(new Event('scroll')),650);
                          setTimeout(()=>{
                            clearInterval(tick);
                            const notice=!!document.querySelector('#omniscrobbler-toast-root[data-visible=true]');
                            const query=new URLSearchParams({stage,focused:String(document.hasFocus()),
                              visible:String(!document.hidden && chapter.getClientRects().length>0),notice:String(notice)});
                            void fetch('/reader-witness?'+query);
                          },4200);
                        },1600);
                      </script>"""
                elif address.path == "/reader-witness":
                    fields = {key: values[0] for key, values in parse_qs(address.query).items()}
                    if fields.get("stage") not in ("before", "after"):
                        self.send_error(400)
                        return
                    witness[fields["stage"]] = fields
                    payload = b"ok"
                else:
                    self.send_error(404)
                    return
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Length", str(len(payload)))
                self.end_headers()
                self.wfile.write(payload)

            def log_message(self, *_args):
                pass

        with ThreadingHTTPServer(("127.0.0.1", 0), FixtureReader) as server:
            Thread(target=server.serve_forever, daemon=True).start()
            origin = f"http://127.0.0.1:{server.server_port}"
            href = origin + path
            pattern = "http://127.0.0.1/*"
            try:
                decide_native_host_prompt(pattern, allow=True)
                driver.switch_to.new_window("tab")
                reader = driver.current_window_handle
                driver.get(href)
                rendered_journey = os.environ.get("E2_JOURNEY") == "reader-rendered"
                if rendered_journey:
                    # Same active, focused document with real geometry in both CSS cases.
                    driver.execute_script("""
                      window.readerPulse=setInterval(()=>dispatchEvent(new Event('scroll')),650);
                    """)
                    for mode in ("opacity", "visibility", "offscreen"):
                        evidence = driver.execute_script("return window.readerRendering(arguments[0]);", mode)
                        assert evidence == {"box": True, "rendered": mode == "offscreen", "focused": True}, evidence
                        time.sleep(3.7)
                        assert not driver.execute_script("""
                            return !!document.querySelector('#omniscrobbler-toast-root[data-visible=true]');
                        """), "CSS-hidden reader showed Tracking"
                    driver.execute_script("clearInterval(window.readerPulse);")
                else:
                    driver.execute_script("window.readerTicks('before', 1);")
                driver.switch_to.new_window("window")
                navigate("/options.html#history")
                observer = driver.current_window_handle

                def background_reader(d):
                    return d.execute_async_script("""
                        const href=arguments[0], done=arguments[arguments.length-1];
                        browser.windows.getAll({populate:true}).then(windows=>done(
                          windows.some(w=>w.focused===true && !w.tabs.some(t=>t.url===href)) &&
                          windows.some(w=>w.focused===false && w.tabs.some(t=>t.url===href && t.active===true))));
                    """, href)

                def snapshot():
                    result = driver.execute_async_script("""
                        const origin=arguments[0], done=arguments[arguments.length-1];
                        (async()=>{
                          const key='lastActivity:'+origin;
                          const activity=(await browser.storage.local.get(key))[key]??null;
                          if(!(await indexedDB.databases()).some(d=>d.name==='omniscrobbler-ledger'))
                            return {activity,rows:[],sessions:[],jobs:0,receipts:0};
                          return await new Promise((resolve,reject)=>{
                            const open=indexedDB.open('omniscrobbler-ledger');
                            open.onerror=()=>reject(open.error);
                            open.onsuccess=()=>{
                              const db=open.result, tx=db.transaction(['events','sessions','queue','receipts']);
                              const rows=tx.objectStore('events').getAll(), sessions=tx.objectStore('sessions').getAll();
                              const jobs=tx.objectStore('queue').count(), receipts=tx.objectStore('receipts').count();
                              tx.onabort=()=>{db.close();reject(tx.error);};
                              tx.oncomplete=()=>{
                                db.close();
                                resolve({activity,rows:rows.result,sessions:sessions.result,jobs:jobs.result,receipts:receipts.result});
                              };
                            };
                          });
                        })().then(done,e=>done({error:String(e)}));
                    """, pattern)
                    assert "error" not in result and result["jobs"] == result["receipts"] == 0, result
                    return result

                if rendered_journey:
                    empty = snapshot()
                    assert empty["rows"] == empty["sessions"] == [] and empty["activity"] is None, (
                        "CSS-hidden reader created History/session/activity", empty)
                    driver.switch_to.window(reader)
                    assert driver.execute_script("return window.readerRendering('visible');") == {
                        "box": True, "rendered": True, "focused": True,
                    }
                    driver.execute_script("""
                        window.readerPulse=setInterval(()=>dispatchEvent(new Event('scroll')),650);
                    """)
                    time.sleep(4.15)
                    driver.execute_script("clearInterval(window.readerPulse);")
                    driver.switch_to.window(observer)
                    active = snapshot()
                    assert len(active["rows"]) == len(active["sessions"]) == 1, active
                    assert active["rows"][0]["startedOnly"] is True
                    assert active["rows"][0]["state"]["url"] == href
                    assert active["sessions"][0]["observedPages"] == [1]
                    print(f"PASS installed Firefox {driver.capabilities['browserVersion']} reader-rendered: "
                          "focused reader ignored CSS-transparent, visibility-hidden and horizontally offscreen layouts; "
                          "rendering the chapter started one local row; zero jobs/receipts")
                    raise SystemExit(0)

                wait.until(background_reader)
                wait.until(lambda _: witness.get("before", {}).get("visible") == "true")
                assert witness["before"]["focused"] == "false", witness
                empty = snapshot()
                assert empty["rows"] == empty["sessions"] == [] and empty["activity"] is None, (
                    "unfocused reader created History/session/activity before any foreground read", empty)
                assert witness["before"]["notice"] == "false", witness

                driver.switch_to.window(reader)
                assert driver.execute_script("return document.hasFocus()")
                driver.execute_script("""
                  window.foregroundTicks=setInterval(()=>dispatchEvent(new Event('scroll')),650);
                """)
                time.sleep(4.25)
                driver.execute_script("clearInterval(window.foregroundTicks); window.readerTicks('after',3);")
                driver.switch_to.window(observer)
                wait.until(background_reader)
                before = snapshot()
                assert len(before["rows"]) == len(before["sessions"]) == 1, before
                assert before["rows"][0]["startedOnly"] is True and before["sessions"][0]["observedPages"] == [1]
                wait.until(lambda _: witness.get("after", {}).get("visible") == "true")
                assert witness["after"]["focused"] == "false"
                assert snapshot() == before, "background page change altered reader progress, History or activity"

                driver.switch_to.window(reader)
                assert driver.execute_script("return document.hasFocus()")
                driver.execute_script("window.readerPage(2); dispatchEvent(new Event('scroll'));")
                time.sleep(0.7)
                driver.execute_script("dispatchEvent(new Event('scroll'));")
                time.sleep(2.1)
                driver.execute_script("dispatchEvent(new Event('scroll'));")
                time.sleep(0.65)
                driver.switch_to.window(observer)
                resumed = snapshot()
                assert [row["id"] for row in resumed["rows"]] == [before["rows"][0]["id"]], resumed
                assert resumed["sessions"][0]["observedPages"] == [1, 2], resumed
                assert resumed["sessions"][0]["readingDwellMs"] <= before["sessions"][0]["readingDwellMs"] + 1000, (
                    "lost-focus dwell was credited", before, resumed)
                print(f"PASS installed Firefox {driver.capabilities['browserVersion']} reader-focus: "
                      "native grant and two real windows; background chapter/page added no History, dwell or activity; "
                      "foreground page resumed the original row with only pages 1 and 2; zero jobs/receipts")
                raise SystemExit(0)
            finally:
                server.shutdown()

    if article_attention or os.environ.get("E2_JOURNEY") == "article-fence":
        from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
        from threading import Thread
        import time

        path = "/article-for-journal"
        title = "Permission-bound article"

        class FixtureArticle(BaseHTTPRequestHandler):
            def do_GET(self):
                if self.path != path:
                    self.send_error(404)
                    return
                body = ("<!doctype html><meta charset=utf-8><title>" + title +
                        "</title><main><h1>" + title + "</h1>" +
                        ("<p>Local reading fixture with enough text for a visible reading surface.</p>" * 70) +
                        "</main>").encode()
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, *_args):
                pass

        with ThreadingHTTPServer(("127.0.0.1", 0), FixtureArticle) as server:
            Thread(target=server.serve_forever, daemon=True).start()
            origin = f"http://127.0.0.1:{server.server_port}"
            href = origin + path
            pattern = "http://127.0.0.1/*"
            try:
                decide_native_host_prompt(pattern, allow=True)
                settings = driver.current_window_handle
                driver.switch_to.new_window("tab")
                article = driver.current_window_handle
                driver.get(href)
                driver.switch_to.window(settings)

                # This real extension tab holds the same Web Lock as the background
                # Journal writer. Revoke only once a real read is queued behind it.
                if not article_attention:
                    assert driver.execute_async_script("""
                        const done=arguments[arguments.length-1];
                        const name='omni:storage:longform:v1';
                        navigator.locks.request(name, ()=>new Promise(release=>{
                          window.releaseJournalFixture=release;
                          done(true);
                        }));
                    """)
                summary = wait.until(lambda d: d.find_element(By.XPATH,
                    "//summary[normalize-space()='Custom video / reader connector wizard']"))
                summary.send_keys(Keys.ENTER)
                section = summary.find_element(By.XPATH, "..")

                def set_field(caption, value):
                    field = section.find_element(By.XPATH,
                        ".//label[contains(normalize-space(.),'" + caption + "')]//input")
                    field.clear()
                    field.send_keys(value)

                set_field("Site origin", origin)
                set_field("Page path pattern", path)
                set_field("Title CSS selector", "main h1")
                set_field("Video, audio or reading-content CSS selector", "main")
                Select(section.find_element(By.TAG_NAME, "select")).select_by_value("article")
                section.find_element(By.XPATH,
                    ".//button[normalize-space()='Preview on open tab']").send_keys(Keys.ENTER)
                save = wait.until(lambda d: next((button for button in section.find_elements(By.XPATH,
                    ".//button[normalize-space()='Save custom connector']") if button.is_enabled()), False))
                save.send_keys(Keys.ENTER)
                wait.until(lambda d: "Local-only connector saved" in section.text)

                def read_journal(d):
                    return d.execute_async_script("""
                        const done=arguments[arguments.length-1];
                        browser.storage.local.get('longform:v1').then(v=>done(v['longform:v1']??[]));
                    """)

                if article_attention:
                    # BiDi reads the options context without selecting its tab; ordinary
                    # Selenium reads would themselves add a tab-activation interruption.
                    probe = MainRealm(driver, "/options.html#sites")
                    try:
                        def snapshot():
                            return json.loads(probe.evaluate("""browser.storage.local
                                .get('longform:v1').then(v=>JSON.stringify(v['longform:v1']??[]))"""))

                        def sample(after=0):
                            assert driver.execute_script("return document.hasFocus()"), driver.current_url
                            driver.execute_script("window.dispatchEvent(new Event('scroll'));")
                            return wait.until(lambda d: next(
                                (row for row in snapshot() if row["updatedAt"] > after), False))

                        def focused_window():
                            return probe.evaluate("""browser.windows.getAll({windowTypes:['normal']})
                                .then(w=>w.filter(x=>x.focused).map(x=>x.id).join(','))""")

                        driver.switch_to.new_window("window")
                        other = driver.current_window_handle
                        other_id = wait.until(lambda d: focused_window())
                        driver.switch_to.window(article)
                        article_id = wait.until(lambda d: (value := focused_window()) != other_id and value)
                        initial = sample()
                        before = sample(initial["updatedAt"])
                        assert before["dwellMs"] > initial["dwellMs"] and before["owner"] == initial["owner"]
                        assert before["paused"] is False

                        # Blur and return both happen between samples in an active tab of
                        # its own window. No authored DOM event substitutes for focus.
                        driver.switch_to.window(other)
                        wait.until(lambda d: focused_window() == other_id)
                        driver.switch_to.window(article)
                        wait.until(lambda d: focused_window() == article_id)
                        assert snapshot() == [before], "a periodic or pause sample intervened in the focus gap"
                        resumed = sample(before["updatedAt"])
                        assert resumed["id"] == before["id"] and resumed["owner"] == before["owner"]
                        assert resumed["updatedAt"] > before["updatedAt"] and resumed["paused"] is False
                        old = os.environ.get("EXPECT_OLD_LONGFORM_ATTENTION_DEFECT") == "1"
                        if old:
                            assert resumed["dwellMs"] > before["dwellMs"], (before, resumed)
                            print(f"RED installed Firefox {driver.capabilities['browserVersion']} article-attention: "
                                  "credited interrupted dwell after a native window blur/return between samples")
                            raise SystemExit(0)

                        assert resumed["dwellMs"] == before["dwellMs"], (before, resumed)
                        continuous = sample(resumed["updatedAt"])
                        assert continuous["dwellMs"] > resumed["dwellMs"]
                        assert continuous["id"] == resumed["id"] and not continuous["qualified"]

                        # Check the second authorization boundary: an earlier native
                        # sample waits at the exact writer lock through the same focus cycle.
                        assert probe.evaluate("""new Promise(resolve => {
                            navigator.locks.request('omni:storage:longform:v1', () => new Promise(release => {
                              window.releaseAttentionFixture=release;
                              resolve(true);
                            }));
                        })""") is True
                        try:
                            driver.execute_script("window.dispatchEvent(new Event('scroll'));")
                            wait.until(lambda d: probe.evaluate("""navigator.locks.query().then(({pending})=>
                                pending.some(lock=>lock.name==='omni:storage:longform:v1'))"""))
                            driver.switch_to.window(other)
                            wait.until(lambda d: focused_window() == other_id)
                            driver.switch_to.window(article)
                            wait.until(lambda d: focused_window() == article_id)
                        finally:
                            probe.evaluate("window.releaseAttentionFixture()")
                        assert probe.evaluate("""navigator.locks.request('omni:storage:longform:v1',()=>true)""") is True
                        assert snapshot() == [continuous], "obsolete pending article sample reached the Journal"
                        assert sample(continuous["updatedAt"])["dwellMs"] == continuous["dwellMs"]

                        assert probe.evaluate("""indexedDB.databases().then(dbs=>!dbs.some(d=>d.name==='omniscrobbler-ledger') ||
                          new Promise((resolve,reject)=>{
                            const open=indexedDB.open('omniscrobbler-ledger');
                            open.onerror=()=>reject(open.error);
                            open.onsuccess=()=>{
                              const db=open.result;
                              const keys=['events','queue','receipts'];
                              const tx=db.transaction(keys);
                              const counts=keys.map(key=>tx.objectStore(key).count());
                              tx.onabort=()=>{db.close();reject(tx.error);};
                              tx.oncomplete=()=>{db.close();resolve(counts.every(n=>n.result===0));};
                            };
                          }))""") is True
                        print(f"PASS installed Firefox {driver.capabilities['browserVersion']} article-attention: "
                              "native two-window interruption credited zero dwell; foreground resumed the same row; "
                              "queued stale sample dropped; zero ordinary History, jobs or delivery receipts")
                        raise SystemExit(0)
                    finally:
                        probe.close()

                driver.switch_to.window(article)
                assert driver.current_url == href and driver.execute_script("return document.hasFocus()")
                driver.find_element(By.TAG_NAME, "body").send_keys(Keys.PAGE_DOWN)
                driver.execute_script("window.dispatchEvent(new Event('scroll'));")
                time.sleep(1.25)
                driver.switch_to.window(settings)
                wait.until(lambda d: d.execute_async_script("""
                    const done=arguments[arguments.length-1];
                    navigator.locks.query().then(({pending})=>done(
                      pending.some(lock=>lock.name==='omni:storage:longform:v1')));
                """))
                assert read_journal(driver) == []
                assert driver.execute_async_script("""
                    const origin=arguments[0], done=arguments[arguments.length-1];
                    browser.permissions.remove({origins:[origin]}).then(done);
                """, pattern)
                wait.until(lambda d: d.execute_async_script("""
                    const origin=arguments[0], done=arguments[arguments.length-1];
                    Promise.all([
                      browser.permissions.contains({origins:[origin]}),
                      browser.scripting.getRegisteredContentScripts(),
                    ]).then(([grant,scripts])=>done(!grant && !scripts.some(s=>s.id===origin)));
                """, pattern))
                driver.execute_script("window.releaseJournalFixture();")
                wait.until(lambda d: d.execute_async_script("""
                    const done=arguments[arguments.length-1];
                    navigator.locks.request('omni:storage:longform:v1',()=>done(true));
                """))
                assert read_journal(driver) == [], "revoked Journal receipt was written after its lock opened"

                decide_native_host_prompt(pattern, allow=True)
                settings = driver.current_window_handle
                driver.switch_to.window(article)
                driver.find_element(By.TAG_NAME, "body").send_keys(Keys.PAGE_DOWN)
                driver.execute_script("window.dispatchEvent(new Event('scroll'));")
                time.sleep(1.2)
                driver.switch_to.window(settings)
                rows = wait.until(read_journal)
                assert len(rows) == 1 and rows[0]["url"] == href and rows[0]["title"] == title
                assert rows[0]["category"] == "article" and rows[0]["qualified"] is False
                assert driver.execute_async_script("""
                    const done=arguments[arguments.length-1];
                    (async()=>{
                      if(!(await indexedDB.databases()).some(d=>d.name==='omniscrobbler-ledger'))
                        return true;
                      return await new Promise((resolve,reject)=>{
                        const open=indexedDB.open('omniscrobbler-ledger');
                        open.onerror=()=>reject(open.error);
                        open.onsuccess=()=>{
                          const db=open.result;
                          const keys=['events','queue','receipts'];
                          const tx=db.transaction(keys);
                          const counts=keys.map(key=>tx.objectStore(key).count());
                          tx.onabort=()=>{db.close();reject(tx.error);};
                          tx.oncomplete=()=>{db.close();resolve(counts.every(n=>n.result===0));};
                        };
                      });
                    })().then(done,e=>done(String(e)));
                """) is True
                print(f"PASS installed Firefox {driver.capabilities['browserVersion']} article-fence: "
                      "custom article wizard, native consent and revocation with a queued browser lock; "
                      "no late write; explicit re-enable created one local Journal observation only")
                raise SystemExit(0)
            finally:
                server.shutdown()

    if os.environ.get("E2_JOURNEY") == "history-destination-retry":
        navigate("/options.html#history")
        wait.until(lambda d: state("ready"))
        record = "fixture-selective-retry"
        assert driver.execute_async_script("""
            const id=arguments[0], done=arguments[arguments.length-1], now=Date.now();
            const open=indexedDB.open('omniscrobbler-ledger');
            open.onerror=()=>done(false);
            open.onsuccess=()=>{
              const db=open.result;
              const tx=db.transaction(['events','receipts'],'readwrite');
              const statuses={simkl:'failed',trakt:'failed',anilist:'ok'};
              tx.objectStore('events').add({
                id,createdAt:now,attempts:2,status:'failed',destinationIds:Object.keys(statuses),
                delivered:statuses,backendRetry:{simkl:{attempts:2},trakt:{attempts:1}},
                state:{kind:'show',connectorId:'generic-video',rawTitle:'Fixture retry by destination',
                  url:'https://example.invalid/retry',season:1,episode:4,progress:1,paused:false,capturedAt:now},
                resolved:{kind:'show',title:'Fixture retry by destination',ids:{simkl:42,trakt:43},
                  confidence:1,source:'user'},
              });
              for(const [backendId,outcome] of Object.entries(statuses))
                tx.objectStore('receipts').add({eventId:id,backendId,outcome,outcomeAt:now,attempts:1,
                  accountId:'synthetic-original-'+backendId,claimToken:'fixture-claim-'+backendId,
                  ...(outcome==='failed'?{retrySource:'ordinary'}:{})});
              tx.onabort=()=>{db.close();done(false);};
              tx.oncomplete=()=>{db.close();done(true);};
            };
        """, record) is True
        driver.refresh()
        entry = wait.until(lambda d: next(
            (li for li in d.find_elements(By.CSS_SELECTOR, "li")
             if li.find_elements(By.XPATH, ".//span[normalize-space()='Fixture retry by destination']")), False))

        def retry_state(d):
            return d.execute_async_script("""
                const id=arguments[0],done=arguments[arguments.length-1];
                const open=indexedDB.open('omniscrobbler-ledger');
                open.onsuccess=()=>{
                  const db=open.result;
                  const tx=db.transaction(['events','queue','receipts'],'readonly');
                  const row=tx.objectStore('events').get(id);
                  const jobs=tx.objectStore('queue').index('byEventId').getAll(id);
                  const receipts=tx.objectStore('receipts').index('byEventId').getAll(id);
                  tx.onabort=()=>{db.close();done(null);};
                  tx.oncomplete=()=>{db.close();done({row:row.result,jobs:jobs.result,receipts:receipts.result});};
                };
            """, record)

        before = retry_state(driver)
        assert before and before["jobs"] == [] and len(before["receipts"]) == 3
        if os.environ.get("EXPECT_OLD_MULTI_DESTINATION_RETRY") == "1":
            entry.find_element(By.XPATH, ".//button[normalize-space()='Retry']").send_keys(Keys.ENTER)
            after = wait.until(lambda d: (result := retry_state(d)) and len(result["jobs"]) == 2 and result)
            assert [job["backendId"] for job in after["jobs"]] == ["simkl", "trakt"], after
            assert [(row["backendId"], row["outcome"]) for row in after["receipts"]] == [("anilist", "ok")]
            print(f"RED installed Firefox {driver.capabilities['browserVersion']} history-destination-retry: "
                  "one undifferentiated History Retry queued both failed destinations and cleared both receipts")
            raise SystemExit(0)

        entry.find_element(By.XPATH, ".//button[normalize-space()='Review delivery retries']").send_keys(Keys.ENTER)
        region = wait.until(lambda d: d.find_element(By.CSS_SELECTOR, 'section[aria-label="Delivery retry review"]'))
        button = wait.until(lambda d: region.find_element(By.XPATH, ".//button[normalize-space()='Queue retry for Simkl']"))
        assert region.find_elements(By.XPATH, ".//button[normalize-space()='Queue retry for Trakt']")
        assert not region.find_elements(By.XPATH, ".//button[contains(.,'AniList')]")
        assert retry_state(driver) == before, "opening review queued or rewrote a receipt"
        # Update only Trakt's reviewed evidence in a second extension document.
        history_url = driver.current_url
        history_tab = driver.current_window_handle
        navigate("/options.html#history")
        other_tab = driver.current_window_handle
        assert other_tab != history_tab and driver.current_url == history_url
        assert driver.execute_async_script("""
            const id=arguments[0], done=arguments[arguments.length-1];
            const open=indexedDB.open('omniscrobbler-ledger');
            open.onsuccess=()=>{
              const db=open.result;
              const tx=db.transaction(['receipts'],'readwrite');
              const receipts=tx.objectStore('receipts');
              const request=receipts.get([id,'trakt']);
              request.onsuccess=()=>receipts.put({...request.result,outcomeAt:request.result.outcomeAt+1});
              tx.onabort=()=>{db.close();done(false);};
              tx.oncomplete=()=>{db.close();done(true);};
            };
        """, record) is True
        driver.close()
        driver.switch_to.window(history_tab)
        changed = retry_state(driver)
        region.find_element(By.XPATH, ".//button[normalize-space()='Queue retry for Trakt']").send_keys(Keys.ENTER)
        wait.until(lambda d: "That receipt or History entry changed. Nothing was queued." in region.text)
        assert retry_state(driver) == changed, "stale receipt review wrote delivery work"
        wait.until(lambda d: region.find_element(By.XPATH,
            ".//button[normalize-space()='Queue retry for Simkl']")).send_keys(Keys.ENTER)
        wait.until(lambda d: "Retry queued for Simkl" in region.text)
        before = changed
        after = retry_state(driver)
        assert [(job["backendId"], job["accountId"], job["status"]) for job in after["jobs"]] == [
            ("simkl", "synthetic-original-simkl", "pending"),
        ], after
        assert after["receipts"] == [row for row in before["receipts"] if row["backendId"] != "simkl"]
        assert after["row"]["delivered"] == {"anilist": "ok", "trakt": "failed"}
        assert driver.execute_async_script("""
            const done=arguments[arguments.length-1];
            browser.storage.local.get(['backends:simkl','backends:trakt','backends:anilist']).then(value=>done(Object.keys(value)));
        """) == []
        driver.refresh()
        assert retry_state(driver) == after, "exact destination or retained receipts changed after reload"
        print(f"PASS installed Firefox {driver.capabilities['browserVersion']} history-destination-retry: "
              "keyboard review wrote nothing and rejected a stale receipt; Simkl queued with its original account, "
              "Trakt failure and AniList success preserved byte-for-byte; no connected providers")
        raise SystemExit(0)

    if os.environ.get("E2_JOURNEY") == "site-recovery-forget":
        # Native host consent establishes real tracking. The independent regrant is
        # a disposable profile fixture, not a second tracking consent.
        pattern = "http://127.0.0.1/*"
        decide_native_host_prompt(pattern, allow=True)

        def tracking_access(d):
            return d.execute_async_script("""
                const p=arguments[0], done=arguments[arguments.length-1];
                Promise.all([
                  browser.permissions.contains({origins:[p]}), browser.scripting.getRegisteredContentScripts(),
                  browser.storage.local.get(['trackedSiteIntent','siteAccessRecovery','lastActivity:'+p]),
                ]).then(([permission,scripts,stores])=>done({
                  permission, script:scripts.some(r=>r.id===p), intent:(stores.trackedSiteIntent??[]).includes(p),
                  recovery:(stores.siteAccessRecovery??[]).includes(p), activity:stores['lastActivity:'+p]??null,
                }),e=>done({error:String(e)}));
            """, pattern)

        assert tracking_access(driver) == {
            "permission": True, "script": True, "intent": True, "recovery": False, "activity": None,
        }
        assert driver.execute_async_script("""
            const p=arguments[0], done=arguments[arguments.length-1];
            browser.permissions.remove({origins:[p]}).then(done);
        """, pattern) is True
        wait.until(lambda d: tracking_access(d) == {
            "permission": False, "script": False, "intent": False, "recovery": True, "activity": None,
        })
        grant_fixture_permission(pattern)
        wait.until(lambda d: tracking_access(d) == {
            "permission": True, "script": False, "intent": False, "recovery": True, "activity": None,
        })
        wait.until(lambda d: d.find_element(By.XPATH, "//button[normalize-space()='Review lost access']")).send_keys(Keys.ENTER)
        recovery = wait.until(lambda d: d.find_element(By.XPATH, "//li[span[@title=" + json.dumps(pattern) + "]]"))
        assert recovery.find_element(By.CSS_SELECTOR, "span[title]").text == pattern
        assert recovery.find_element(By.XPATH, ".//button[normalize-space()='Restore access']").accessible_name == (
            "Restore access for " + pattern
        )
        forget = recovery.find_element(By.XPATH, ".//button[normalize-space()='Forget']")
        assert forget.accessible_name == "Forget recovery for " + pattern
        forget.send_keys(Keys.ENTER)
        expected = os.environ.get("EXPECT_OLD_FORGET_REVOCATION") != "1"
        wait.until(lambda d: tracking_access(d) == {
            "permission": expected, "script": False, "intent": False, "recovery": False, "activity": None,
        })
        if not expected:
            print(f"RED Firefox {driver.capabilities['browserVersion']} site-recovery-forget: "
                  "Forget removed an independently re-granted browser permission along with the suggestion")
        else:
            wait.until(lambda d: not d.find_elements(By.XPATH, "//button[normalize-space()='Review lost access']"))
            wait.until(lambda d: d.switch_to.active_element.get_attribute("id") == "custom-site-address")
            driver.refresh()
            wait.until(lambda d: tracking_access(d) == {
                "permission": True, "script": False, "intent": False, "recovery": False, "activity": None,
            })
            print(f"PASS installed Firefox {driver.capabilities['browserVersion']} site-recovery-forget: "
                  "native Allow/revoke and independent fixture regrant; keyboard Forget removed only the suggestion, "
                  "preserving the grant without rearming tracking after reload")
        raise SystemExit(0)

    if os.environ.get("E2_JOURNEY") == "first-use":
        pattern = "https://onboarding-fixture.invalid/*"
        # The mode proxies all HTTP(S) to an unused loopback port; no fixture site is visited.
        driver.set_window_size(445, 770)
        navigate("/popup.html")
        popup = driver.current_window_handle

        def body_has(phrase):
            return phrase.casefold() in driver.find_element(By.TAG_NAME, "body").text.casefold()

        def button(label):
            return driver.find_element(By.XPATH, "//button[normalize-space()='" + label + "']")

        def check_layout():
            viewport = driver.execute_script("return [innerWidth,document.documentElement.scrollWidth];")
            assert viewport[1] <= viewport[0], viewport
            return viewport[0]

        try:
            wait.until(lambda _: body_has("Start tracking"))
        except TimeoutException as error:
            signal = driver.execute_async_script("""
                const done=arguments[arguments.length-1];
                Promise.allSettled([
                  browser.tabs.query({active:true,currentWindow:true}),
                  browser.scripting.getRegisteredContentScripts(),
                  browser.storage.local.get('trackedSiteIntent'),
                  indexedDB.databases(),
                ]).then(results=>done(results.map(x=>x.status==='fulfilled'?'fulfilled':String(x.reason))));
            """)
            raise AssertionError((driver.find_element(By.TAG_NAME, "body").text, signal)) from error
        assert body_has("No account is needed to keep a local history.")
        assert not driver.find_elements(By.XPATH, "//button[normalize-space()='Track site']")
        width = check_layout()
        tabs_before = set(driver.window_handles)
        button("Choose sites to track").send_keys(Keys.ENTER)
        settings = wait.until(lambda d: next(iter(set(d.window_handles) - tabs_before), False))
        driver.switch_to.window(settings)
        wait.until(lambda _: body_has("No sites tracked yet."))
        assert body_has("Keeping a local history does not require connecting an account.")
        assert driver.find_element(By.XPATH, "//ol//a[normalize-space()='History']").is_displayed()
        assert not driver.execute_async_script("""
            const done=arguments[arguments.length-1];
            browser.permissions.contains({origins:[arguments[0]]}).then(done);
        """, pattern)
        grant_fixture_permission(pattern)
        field = wait.until(lambda d: next((el for el in d.find_elements(
            By.CSS_SELECTOR, "#custom-site-address")
            if el.is_displayed() and el.is_enabled()), False))
        field.send_keys(pattern)
        button("Add site").send_keys(Keys.ENTER)
        wait.until(lambda _: body_has("Manage tracked sites (1)"))
        check_layout()
        driver.switch_to.window(popup)
        wait.until(lambda _: body_has("Open a trackable website tab"))
        assert not body_has("Start tracking"), "local history is empty but setup is no longer empty"
        check_layout()
        driver.switch_to.window(settings)
        button("Manage tracked sites (1)").send_keys(Keys.ENTER)
        button("Revoke").send_keys(Keys.ENTER)
        wait.until(lambda _: body_has("No sites tracked yet."))
        assert not driver.execute_async_script("""
            const done=arguments[arguments.length-1];
            browser.permissions.contains({origins:[arguments[0]]}).then(done);
        """, pattern)
        driver.switch_to.window(popup)
        wait.until(lambda _: body_has("Start tracking"))
        check_layout()
        print(f"PASS installed Firefox {driver.capabilities['browserVersion']} first-use: "
              f"keyboard Popup → Sites → add/revoke; setup state updates without reload; viewport {width}px")
        raise SystemExit(0)

    if export_heartbeat or registration_drift or blocklist_pending or os.environ.get("E2_JOURNEY") in ("video-route", "video-permission", "video-rendered", "video-focus", "video-local-completion", "video-registration"):
        import subprocess
        import tempfile
        import time
        from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
        from threading import Thread

        local_completion = os.environ.get("E2_JOURNEY") == "video-local-completion"
        with tempfile.TemporaryDirectory(prefix="omni-silent-video-") as directory:
            webm = Path(directory) / "silent.webm"
            subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-f", "lavfi",
                            "-i", "color=c=teal:s=160x90:r=5", "-t", "10" if local_completion else "80", "-an",
                            "-c:v", "libvpx-vp9", str(webm)], check=True, timeout=25)
            media = webm.read_bytes()
            focus_receipts = {}

            class Fixture(BaseHTTPRequestHandler):
                def do_GET(self):
                    if self.path.startswith("/focus-witness?"):
                        query = parse_qs(urlsplit(self.path).query)
                        stage = query.get("stage", [""])[0]
                        if stage not in ("first-background", "established-background"):
                            self.send_error(400)
                            return
                        focus_receipts[stage] = {key: query.get(key, [""])[0]
                            for key in ("playing", "focused", "woke", "notice")}
                        payload, content_type = b"ok", "text/plain"
                    elif self.path in ("/old.webm", "/new.webm"):
                        payload, content_type = media, "video/webm"
                    elif self.path == "/focus-feature":
                        payload = b"""<!doctype html><title>Window focus feature</title>
                          <meta property="og:title" content="Window focus feature">
                          <video muted controls width="480" height="270" src="/old.webm"></video>
                          <script>
                            const fixtureVideo=document.querySelector('video');
                            window.queueBackgroundFixture=(stage,start)=>{
                              setTimeout(async()=>{
                                if(start) await fixtureVideo.play();
                                window.dispatchEvent(new Event('scroll'));
                                setTimeout(()=>{
                                  const host=document.querySelector('#omniscrobbler-toast-root[data-visible=true]');
                                  const notice=host?.shadowRoot?.querySelector('.card')?.getAttribute('data-state')||'none';
                                  const report=new URLSearchParams({stage,playing:String(!fixtureVideo.paused && fixtureVideo.readyState>=3 && fixtureVideo.currentTime>0.1),focused:String(document.hasFocus()),woke:'true',notice});
                                  void fetch('/focus-witness?'+report);
                                },800);
                              },2500);
                            };
                          </script>"""
                        content_type = "text/html; charset=utf-8"
                    elif self.path == "/rendered":
                        payload = b"""<!doctype html><title>Visible feature</title>
                          <meta property="og:title" content="Visible feature">
                          <button id="teasers" onclick="Promise.all([...document.querySelectorAll('.teaser')].map(v=>v.play()))">Play previews</button>
                          <button id="play" onclick="document.querySelector('#feature').play()">Play feature</button>
                          <video id="feature" muted controls width="480" height="270" src="/old.webm"></video>
                          <div style="opacity:0"><video class="teaser" muted width="960" height="540" src="/new.webm"></video></div>
                          <div style="visibility:hidden"><video class="teaser" muted width="960" height="540" src="/new.webm"></video></div>
                          <div style="content-visibility:hidden"><video class="teaser" muted width="960" height="540" src="/new.webm"></video></div>"""
                        content_type = "text/html; charset=utf-8"
                    elif self.path == "/old":
                        payload = b"""<!doctype html><title>Original episode</title>
                            <meta property="og:title" content="Original episode">
                            <video muted controls width="480" height="270" src="/old.webm"></video>
                            <button id="play" onclick="document.querySelector('video').play()">Play</button>"""
                        content_type = "text/html; charset=utf-8"
                    else:
                        self.send_error(404)
                        return
                    self.send_response(200)
                    self.send_header("Content-Type", content_type)
                    self.send_header("Content-Length", str(len(payload)))
                    self.send_header("Cache-Control", "no-store")
                    self.end_headers()
                    self.wfile.write(payload)

                def log_message(self, *_args):
                    pass

            with ThreadingHTTPServer(("127.0.0.1", 0), Fixture) as server:
                task = Thread(target=server.serve_forever, daemon=True)
                task.start()
                try:
                    origin = f"http://127.0.0.1:{server.server_port}"
                    pattern = "http://127.0.0.1/*"
                    if export_heartbeat or registration_drift or blocklist_pending or os.environ.get("E2_JOURNEY") in ("video-rendered", "video-focus", "video-local-completion", "video-registration"):
                        if os.environ.get("E2_JOURNEY") == "video-rendered":
                            decide_native_host_prompt(pattern, allow=False)
                        decide_native_host_prompt(pattern, allow=True)
                    else:
                        navigate("/options.html#sites")
                        grant_fixture_permission(pattern)
                        assert driver.execute_async_script("""
                            const done=arguments[arguments.length-1];
                            browser.permissions.contains({origins:[arguments[0]]}).then(done);
                        """, pattern)
                        field = wait.until(lambda d: next((el for el in d.find_elements(
                            By.CSS_SELECTOR, "#custom-site-address")
                            if el.is_displayed() and el.is_enabled()), False))
                        field.send_keys(pattern)
                        driver.find_element(By.XPATH, "//button[normalize-space()='Add site']").send_keys(Keys.ENTER)
                        wait.until(lambda d: d.execute_async_script("""
                            const done=arguments[arguments.length-1];
                            browser.scripting.getRegisteredContentScripts().then(v=>done(v.some(r=>r.id===arguments[0])));
                        """, pattern))
                    if blocklist_pending:
                        navigate("/options.html#preferences")
                        pane = MainRealm(driver)
                        try:
                            assert driver.current_url.endswith("/options.html#preferences")
                            driver.switch_to.new_window("tab")
                            driver.get(origin + "/old")
                            wait.until(lambda d: d.execute_script(
                                "return document.hasFocus() && document.querySelector('video')?.readyState>=2"))
                            assert pane.evaluate("""navigator.locks.request('omni:storage:sessions',()=>true)""") is True
                            assert pane.evaluate("""new Promise(resolve=>{
                                navigator.locks.request('omni:storage:sessions',()=>new Promise(release=>{
                                  window.releaseBlockFixture=release;resolve(true);
                                }));
                            })""") is True

                            def snapshot():
                                return json.loads(pane.evaluate("""
                                  (async()=>{
                                    const activity=(await browser.storage.local.get('lastActivity:http://127.0.0.1/*'))
                                      ['lastActivity:http://127.0.0.1/*']??null;
                                    const db=await new Promise((ok,bad)=>{
                                      const request=indexedDB.open('omniscrobbler-ledger');
                                      request.onsuccess=()=>ok(request.result);request.onerror=()=>bad(request.error);
                                    });
                                    return new Promise((ok,bad)=>{
                                      const stores=['events','sessions','queue','receipts'];
                                      const tx=db.transaction(stores,'readonly');
                                      const results=stores.map(key=>tx.objectStore(key).getAll());
                                      tx.onabort=()=>{db.close();bad(tx.error)};
                                      tx.oncomplete=()=>{db.close();ok(JSON.stringify({
                                        ...Object.fromEntries(stores.map((key,i)=>[key,results[i].result])),
                                        activity,
                                      }))};
                                    });
                                  })()
                                """))

                            try:
                                driver.find_element(By.ID, "play").send_keys(Keys.ENTER)
                                wait.until(lambda d: d.execute_script("""
                                    const player=document.querySelector('video');
                                    return document.hasFocus() && !player.paused && player.currentTime>0.35;
                                """))
                                wait.until(lambda d: pane.evaluate("""navigator.locks.query().then(({pending})=>
                                    pending.some(row=>row.name==='omni:storage:sessions'))"""))
                                before = snapshot()
                                assert before == {"events": [], "sessions": [], "queue": [],
                                                  "receipts": [], "activity": None}, before
                                # Save the current title block in the real extension settings
                                # context without changing active player focus or permission.
                                assert pane.evaluate("""navigator.locks.request('omni:storage:settings',async()=>{
                                    const {settings}=await browser.storage.local.get('settings');
                                    await browser.storage.local.set({settings:{...settings,
                                      blocklist:{titles:['Original episode'],sites:[]}}});
                                    return true;
                                })""") is True
                                assert driver.execute_script("return document.hasFocus()")
                            finally:
                                pane.evaluate("window.releaseBlockFixture()")
                            assert pane.evaluate("""navigator.locks.request('omni:storage:sessions',()=>true)""") is True
                            if os.environ.get("EXPECT_OLD_BLOCKLIST_PENDING_DEFECT") == "1":
                                old = wait.until(lambda d: (got:=snapshot())["events"] and got)
                                assert len(old["events"]) == 1 and old["events"][0]["startedOnly"]
                                assert old["sessions"] and not old["queue"] and not old["receipts"]
                                print(f"RED installed Firefox {driver.capabilities['browserVersion']} blocklist-pending: "
                                      "a started row and resume session landed after the title block was saved")
                                raise SystemExit(0)

                            assert snapshot() == before, "an excluded sample reached durable capture"
                            driver.execute_script("window.dispatchEvent(new Event('scroll'));")
                            time.sleep(0.65)
                            assert snapshot() == before, "blocked playback created capture or activity"
                            assert not driver.execute_script("""
                                return !!document.querySelector('#omniscrobbler-toast-root[data-visible=true]');
                            """)
                            assert pane.evaluate("""browser.permissions.contains({origins:['http://127.0.0.1/*']})""") is True
                            # Keep the exact native grant and player. Remove only the fixture exclusion.
                            assert pane.evaluate("""navigator.locks.request('omni:storage:settings',async()=>{
                                const {settings}=await browser.storage.local.get('settings');
                                await browser.storage.local.set({settings:{...settings,
                                  blocklist:{titles:[],sites:[]}}});
                                return true;
                            })""") is True
                            driver.execute_script("window.dispatchEvent(new Event('scroll'));")
                            recovered = wait.until(lambda d: (got:=snapshot())["events"] and got["activity"] and got)
                            assert len(recovered["events"]) == 1 and recovered["events"][0]["startedOnly"]
                            assert recovered["sessions"] and not recovered["queue"] and not recovered["receipts"]
                            print(f"PASS installed Firefox {driver.capabilities['browserVersion']} blocklist-pending: "
                                  "title blocked after native session lock wait; zero History/session/activity/notice; "
                                  "removing only the exclusion resumed one local Started with no jobs or receipts")
                            raise SystemExit(0)
                        finally:
                            pane.close()
                    if local_completion:
                        assert driver.execute_async_script("""
                          const done=arguments[arguments.length-1];
                          browser.storage.local.get('settings').then(({settings})=>
                            browser.storage.local.set({settings:{...settings,
                              thresholds:{videoThreshold:0.2,minDurationSeconds:5}}}
                            )).then(()=>done(true),()=>done(false));
                        """)
                    if export_heartbeat:
                        navigate("/options.html#history")
                        wait.until(lambda d: state("ready"))
                        navigate("/options.html#preferences")
                        assert driver.execute_async_script("""
                          const done=arguments[arguments.length-1], req=indexedDB.open('omniscrobbler-ledger');
                          req.onerror=()=>done(false);
                          req.onsuccess=()=>{
                            const db=req.result, t=db.transaction(['events','meta'],'readwrite'), events=t.objectStore('events');
                            const now=Date.now()-60_000, marker=t.objectStore('meta').get('migrationVersion');
                            marker.onsuccess=()=>{
                              if(marker.result?.value!==1){t.abort();return;}
                              for(let i=0;i<1002;i++) events.add({
                                id:'fixture-export-'+String(i).padStart(4,'0'),createdAt:now,status:'pending',attempts:0,
                                delivered:{},resolutionPending:false,state:{connectorId:'fixture',kind:'movie',
                                rawTitle:'Export fixture '+i,url:'https://example.test/watch',progress:1,paused:false,capturedAt:now},
                              });
                            };
                            t.oncomplete=()=>{db.close();done(true);};t.onabort=()=>{db.close();done(false);};
                          };
                        """) is True
                    history_tab = driver.current_window_handle
                    driver.switch_to.new_window("tab")
                    player_tab = driver.current_window_handle
                    rendered_journey = os.environ.get("E2_JOURNEY") == "video-rendered"
                    focus_journey = os.environ.get("E2_JOURNEY") == "video-focus"
                    media_path = "/focus-feature" if focus_journey else "/rendered" if rendered_journey else "/old"
                    driver.get(origin + media_path)

                    def ledger(full=False):
                        previous_tab = driver.current_window_handle
                        if previous_tab != history_tab:
                            driver.switch_to.window(history_tab)
                        try:
                            result = driver.execute_async_script("""
                              const done=arguments[arguments.length-1];
                              (async()=>{
                                if(!(await indexedDB.databases()).some(v=>v.name==='omniscrobbler-ledger'))
                                  return {events:[],sessions:[],jobs:0,receipts:0};
                                return await new Promise((resolve,reject)=>{
                                  const open=indexedDB.open('omniscrobbler-ledger');
                                  open.onerror=()=>reject(open.error);
                                  open.onsuccess=()=>{
                                    const db=open.result;
                                    const tx=db.transaction(['events','sessions','queue','receipts']);
                                    const events=tx.objectStore('events').getAll();
                                    const sessions=tx.objectStore('sessions').getAll();
                                    const jobs=tx.objectStore('queue').count();
                                    const receipts=tx.objectStore('receipts').count();
                                    tx.onabort=()=>{db.close();reject(tx.error);};
                                    tx.oncomplete=()=>{
                                      db.close();
                                      resolve({events:events.result,sessions:sessions.result,jobs:jobs.result,receipts:receipts.result});
                                    };
                                  };
                                });
                              })().then(done,e=>done({error:String(e)}));
                            """)
                            assert "error" not in result, result
                            assert result["jobs"] == result["receipts"] == 0, result
                            return result if full else result["events"]
                        finally:
                            if previous_tab != history_tab:
                                driver.switch_to.window(previous_tab)

                    def wake():
                        driver.execute_script("window.dispatchEvent(new Event('scroll'));")

                    def activity():
                        previous_tab = driver.current_window_handle
                        if previous_tab != history_tab:
                            driver.switch_to.window(history_tab)
                        try:
                            return driver.execute_async_script("""
                              const origin=arguments[0], done=arguments[arguments.length-1];
                              const accepted='lastActivity:'+origin, legacy='lastRead:'+origin;
                              browser.storage.local.get([accepted,legacy]).then(v=>done({
                                accepted:v[accepted]??null,legacy:v[legacy]??null,
                              }));
                            """, pattern)
                        finally:
                            if previous_tab != history_tab:
                                driver.switch_to.window(previous_tab)

                    if export_heartbeat:
                        driver.find_element(By.ID, "play").send_keys(Keys.ENTER)
                        wake()
                        wait.until(lambda d: d.execute_script("""
                            const video=document.querySelector('video');
                            return !video.paused && video.readyState>=3 && video.currentTime>0.3
                              && !!document.querySelector('#omniscrobbler-toast-root[data-visible=true]');
                        """))
                        driver.switch_to.window(history_tab)
                        realm = MainRealm(driver)
                        try:
                            assert realm.evaluate("""
                              (() => {
                                const read=Blob.prototype.arrayBuffer;
                                Blob.prototype.arrayBuffer=async function(...args) {
                                  if (!window.releaseFixtureArchive && this.type==='application/json' && this.size>100000) {
                                    await new Promise(resolve=>window.releaseFixtureArchive=resolve);
                                  }
                                  return read.call(this,...args);
                                };
                                return true;
                              })()
                            """) is True
                            driver.find_element(By.XPATH, "//button[normalize-space()='Export restorable backup']").send_keys(Keys.ENTER)
                            wait.until(lambda d: realm.evaluate("typeof window.releaseFixtureArchive==='function'"))

                            def fixture_snapshot():
                                return json.loads(realm.evaluate("""
                                  (async()=>{
                                    const db=await new Promise((ok,bad)=>{
                                      const r=indexedDB.open('omniscrobbler-ledger');
                                      r.onsuccess=()=>ok(r.result);r.onerror=()=>bad(r.error);
                                    });
                                    return new Promise((ok,bad)=>{
                                      const tx=db.transaction(['events','sessions','meta','queue','receipts']);
                                      const ev=tx.objectStore('events').getAll(), ss=tx.objectStore('sessions').getAll(),
                                        global=tx.objectStore('meta').get('revision'), hint=tx.objectStore('meta').get('revision:session-only'),
                                        queue=tx.objectStore('queue').count(), receipts=tx.objectStore('receipts').count();
                                      tx.onabort=()=>{db.close();bad(tx.error);};
                                      tx.oncomplete=()=>{
                                        db.close();ok(JSON.stringify({
                                          rows:ev.result.length, started:ev.result.find(row=>row.state.rawTitle==='Original episode'),
                                          session:ss.result.find(row=>row.rawTitle==='Original episode'),
                                          revision:global.result?.value,hint:hint.result??null,jobs:queue.result,receipts:receipts.result,
                                        }));
                                      };
                                    });
                                  })()
                                """))

                            before = fixture_snapshot()
                            assert before["rows"] == 1003 and before["started"]["startedOnly"], before
                            driver.switch_to.window(player_tab)
                            driver.execute_script("document.dispatchEvent(new Event('visibilitychange'));")
                            def wrote_session(_):
                                after = fixture_snapshot()
                                return after if (after["revision"] > before["revision"]
                                    and after.get("session", {}).get("lastSeenAt", 0) > before["session"]["lastSeenAt"]) else False
                            during = WebDriverWait(driver, 7).until(wrote_session)
                            assert during["started"] == before["started"] and during["rows"] == before["rows"], (before,during)
                            assert during["jobs"] == during["receipts"] == 0
                            driver.switch_to.window(history_tab)
                            realm.evaluate("window.releaseFixtureArchive(); true")
                            if os.environ.get("EXPECT_OLD_EXPORT_REVISION_ABORT") == "1":
                                wait.until(lambda d: "History changed" in d.find_element(By.TAG_NAME, "body").text)
                                assert not driver.find_elements(By.XPATH, "//button[normalize-space()='Download manifest']")
                                print(f"RED Firefox {driver.capabilities['browserVersion']}: real playback-only session revision cancelled backup of unchanged History")
                            else:
                                assert during["hint"]["ledgerRevision"] == during["revision"], during
                                assert wait.until(lambda d: d.find_element(By.XPATH, "//button[normalize-space()='Download manifest']")).is_enabled()
                                assert "Exported 1003 entries" in driver.find_element(By.TAG_NAME, "body").text
                                final = fixture_snapshot()
                                assert final["rows"] == 1003 and final["jobs"] == final["receipts"] == 0
                                print(f"PASS Firefox {driver.capabilities['browserVersion']}: native-approved silent loopback player "
                                      "committed a session-only update across an actual paused backup; complete 1,003-entry manifest published")
                        finally:
                            realm.close()
                        raise SystemExit(0)

                    if registration_drift or os.environ.get("E2_JOURNEY") == "video-registration":
                        # Start on the installed dynamic script, then remove its future
                        # registration without changing the current document, grant or intent.
                        wait.until(lambda d: d.find_element(By.ID, "play")).send_keys(Keys.ENTER)
                        driver.execute_script("""
                            window.registrationWake=setInterval(()=>window.dispatchEvent(new Event('scroll')),650);
                        """)
                        wait.until(lambda d: d.execute_script("""
                            return !!document.querySelector('#omniscrobbler-toast-root[data-visible=true]');
                        """))
                        original = wait.until(lambda _d: (rows[0] if len(rows := ledger()) == 1 else False))
                        original_activity = wait.until(lambda _d: activity()["accepted"])
                        driver.switch_to.window(history_tab)
                        access = driver.execute_async_script("""
                            const pattern=arguments[0], drift=arguments[1], done=arguments[arguments.length-1];
                            (async()=>{
                              const before=(await browser.scripting.getRegisteredContentScripts({ids:[pattern]}))[0];
                              if(drift) await browser.scripting.updateContentScripts([{id:pattern,excludeMatches:[pattern]}]);
                              else await browser.scripting.unregisterContentScripts({ids:[pattern]});
                              const [grant,scripts,storage]=await Promise.all([
                                browser.permissions.contains({origins:[pattern]}),
                                browser.scripting.getRegisteredContentScripts(),
                                browser.storage.local.get('trackedSiteIntent'),
                              ]);
                              const after=scripts.find(script=>script.id===pattern);
                              return {grant,registered:!!after,excluded:after?.excludeMatches?.includes(pattern)??false,
                                before,intent:storage.trackedSiteIntent.includes(pattern)};
                            })().then(done,e=>done({error:String(e)}));
                        """, pattern, registration_drift)
                        native_shape = access.pop("before", None)
                        assert native_shape and native_shape["matches"] == [pattern], access
                        assert access == {"grant": True, "registered": registration_drift,
                                          "excluded": registration_drift, "intent": True}, access
                        driver.switch_to.window(player_tab)
                        driver.execute_script("""
                            history.pushState(null, '', '/new-after-loss');
                            document.title='Unregistered feature';
                            document.querySelector('meta').content='Unregistered feature';
                            document.querySelector('video').src='/new.webm';
                        """)
                        wait.until(lambda d: d.find_element(By.ID, "play")).send_keys(Keys.ENTER)
                        wait.until(lambda d: d.execute_script("""
                            const v=document.querySelector('video');
                            return document.hasFocus() && !v.paused && v.readyState>=3 && v.currentTime>3;
                        """))
                        evidence = ledger(full=True)
                        if registration_drift and os.environ.get("EXPECT_OLD_REGISTRATION_DRIFT_DEFECT") == "1":
                            assert len(evidence["events"]) == 2 and any(
                                row["id"] != original["id"] and row["startedOnly"] and
                                row["state"]["url"] == origin + "/new-after-loss" for row in evidence["events"]), evidence
                            assert activity()["accepted"] > original_activity
                            print(f"RED Firefox {driver.capabilities['browserVersion']}: native registration still had the expected ID "
                                  "but excluded all of its pages; the already-loaded script still wrote a new Started row and activity")
                            raise SystemExit(0)
                        assert [row["id"] for row in evidence["events"]] == [original["id"]], (
                            "unregistered playback created a History row with only grant and intent", evidence)
                        assert activity()["accepted"] == original_activity, "unregistered playback updated site activity"
                        assert not driver.execute_script("""
                            return !!document.querySelector('#omniscrobbler-toast-root[data-visible=true]');
                        """), "unregistered playback showed Tracking"
                        driver.switch_to.window(history_tab)
                        repair = wait.until(lambda d: next((button for button in d.find_elements(
                            By.XPATH, "//button[normalize-space()='Repair tracking']")
                            if button.is_displayed() and button.is_enabled()), False))
                        assert "missing a browser registration" in driver.find_element(By.TAG_NAME, "body").text
                        repair.send_keys(Keys.ENTER)
                        wait.until(lambda d: d.execute_async_script("""
                            const pattern=arguments[0], done=arguments[arguments.length-1];
                            Promise.all([
                              browser.permissions.contains({origins:[pattern]}),
                              browser.scripting.getRegisteredContentScripts()
                            ]).then(([grant,scripts])=>done(grant && scripts.some(r=>
                              r.id===pattern && r.matches?.length===1 && r.matches[0]===pattern &&
                              r.js?.length===1 && ['content-scripts/scrobbler.js','/content-scripts/scrobbler.js'].includes(r.js[0]) &&
                              !r.excludeMatches?.length)));
                        """, pattern))
                        wait.until(lambda d: "Manage tracked sites (1)" in d.find_element(By.TAG_NAME, "body").text)
                        driver.set_context("chrome")
                        try:
                            assert driver.execute_script("""
                                return !PopupNotifications.getNotification(
                                  'addon-webext-permissions', gBrowser.selectedBrowser);
                            """), "repair must not open a permission prompt"
                        finally:
                            driver.set_context("content")
                        driver.switch_to.window(player_tab)
                        wake()
                        rows = wait.until(lambda d: (rows if len(rows := ledger()) == 2 else False))
                        assert rows[0]["id"] == original["id"] or rows[1]["id"] == original["id"]
                        recovered = next(row for row in rows if row["id"] != original["id"])
                        assert recovered["state"]["url"] == origin + "/new-after-loss"
                        assert recovered["startedOnly"] is True
                        assert activity()["accepted"] > original_activity
                        assert driver.execute_script("return window.registrationWake>0"), (
                            "repair proof must use the originally injected document, not reload")
                        condition = "wrong same-ID browser registration" if registration_drift else "absent browser registration"
                        print(f"PASS installed Firefox {driver.capabilities['browserVersion']} {os.environ['E2_JOURNEY']}: "
                              f"native host Allow; already-injected player denied with {condition}; "
                              "repair restored the canonical registration and one local Started without reload or new consent; zero jobs/receipts")
                        raise SystemExit(0)

                    if local_completion:
                        wait.until(lambda d: d.find_element(By.ID, "play")).send_keys(Keys.ENTER)
                        driver.execute_script("window.setInterval(()=>window.dispatchEvent(new Event('scroll')),650);")
                        def completion_notice(d):
                            notice = d.execute_script("""
                              const host=document.querySelector('#omniscrobbler-toast-root[data-visible=true]');
                              const card=host?.shadowRoot?.querySelector('.card');
                              const mode=card?.getAttribute('data-state');
                              return mode && !['started','tracking'].includes(mode) ? {
                                mode, label:card.querySelector('.eyebrow').textContent,
                                cancelVisible:card.querySelector('.cancel').getClientRects().length>0,
                                countdown:card.querySelector('.countdown').getAttribute('data-countdown')
                              } : null;
                            """)
                            return notice or False
                        notice = wait.until(completion_notice)
                        assert notice["mode"] == "saved-local", notice
                        assert notice["label"].startswith("Saved on this device"), notice
                        assert not notice["cancelVisible"] and notice["countdown"] == "idle", notice
                        rows = ledger()
                        assert len(rows) == 1 and not rows[0].get("startedOnly"), rows
                        assert rows[0].get("resolutionPending") is False, rows
                        assert not rows[0].get("destinationIds"), rows
                        print(f"PASS installed Firefox {driver.capabilities['browserVersion']} video-local-completion: "
                              "native host Allow, decoded playback, one finalized local occurrence, "
                              "Saved on this device, no invented undo, zero destination jobs or receipts")
                        raise SystemExit(0)

                    if focus_journey:
                        wait.until(lambda d: d.execute_script("return document.querySelector('video').readyState>=2;"))
                        driver.execute_script("window.queueBackgroundFixture('first-background', true);")
                        driver.switch_to.new_window("window")
                        navigate("/options.html#history")
                        history_tab = driver.current_window_handle

                        def is_real_unfocused_silent_player(d):
                            return d.execute_async_script("""
                                const href=arguments[0], done=arguments[arguments.length-1];
                                browser.windows.getAll({populate:true}).then(windows=>done(
                                  windows.some(w=>w.focused===true && !w.tabs.some(t=>t.url===href)) &&
                                  windows.some(w=>w.focused===false && w.tabs.some(t=>
                                    t.url===href && t.active===true && t.audible!==true))));
                            """, origin + media_path)

                        wait.until(is_real_unfocused_silent_player)
                        receipt = {"playing": "true", "focused": "false", "woke": "true"}
                        wait.until(lambda _: all(focus_receipts.get("first-background", {}).get(k) == v for k, v in receipt.items()))
                        time.sleep(0.4)
                        assert ledger() == [], "unfocused silent playback created a Started row"
                        before_proof = (focus_receipts["first-background"]["notice"], activity())
                        assert before_proof == ("none", {"accepted": None, "legacy": None}), (
                            "unadmitted playback showed Tracking or wrote last activity", before_proof)

                        driver.switch_to.window(player_tab)
                        wait.until(lambda d: d.execute_script("return document.hasFocus()"))
                        wake()
                        time.sleep(0.8)
                        first = wait.until(lambda _: (value if len((value := ledger(full=True))["events"]) == 1 else False))
                        original_id = first["events"][0]["id"]
                        assert first["events"][0]["startedOnly"] is True
                        wait.until(lambda d: d.execute_script("""
                          return document.querySelector('#omniscrobbler-toast-root[data-visible=true]')
                              ?.shadowRoot?.querySelector('.card')?.getAttribute('data-state')==='started';
                        """))
                        initial_activity = activity()
                        assert isinstance(initial_activity["accepted"], int) and initial_activity["legacy"] is None, initial_activity

                        driver.execute_script("window.queueBackgroundFixture('established-background', false);")
                        driver.switch_to.window(history_tab)
                        wait.until(is_real_unfocused_silent_player)
                        wait.until(lambda _: all(focus_receipts.get("established-background", {}).get(k) == v for k, v in receipt.items()))
                        time.sleep(0.4)
                        during = ledger(full=True)
                        assert during["events"] == first["events"], "unfocused playback advanced existing local History"
                        assert during["sessions"] == first["sessions"], "unfocused playback wrote the active session"
                        assert activity() == initial_activity, "unfocused playback advanced the activity stamp"
                        before_session = next(row for row in first["sessions"] if row.get("occurrenceId") == original_id)

                        driver.switch_to.window(player_tab)
                        wait.until(lambda d: d.execute_script("return document.hasFocus()"))
                        wake()
                        time.sleep(0.8)

                        def reattested(_):
                            value = ledger(full=True)
                            assert [row["id"] for row in value["events"]] == [original_id]
                            return next((row for row in value["sessions"] if row.get("occurrenceId") == original_id
                                         and row["lastSeenAt"] > before_session["lastSeenAt"]), False)

                        resumed = wait.until(reattested)
                        assert resumed.get("watchedSeconds", 0) == before_session.get("watchedSeconds", 0), (
                            "brief unfocused playback was credited on return", before_session, resumed)
                        assert activity()["accepted"] > initial_activity["accepted"], "admitted resume did not advance activity"
                        print(f"PASS installed Firefox {driver.capabilities['browserVersion']} video-focus: "
                              "two real windows; unadmitted playback produced no toast, activity stamp or row; "
                              "focus recorded once with Started and activity; second blur preserved History and activity; "
                              "refocus resumed without crediting the gap; zero jobs/receipts")
                        raise SystemExit(0)

                    if rendered_journey:
                        wait.until(lambda d: d.execute_script("""
                            return [...document.querySelectorAll('.teaser')].every(v=>v.readyState>=2);
                        """))
                        driver.execute_script("""
                            for (const v of document.querySelectorAll('.teaser')) v.currentTime=40;
                        """)
                        wait.until(lambda d: d.find_element(By.ID, "teasers")).send_keys(Keys.ENTER)
                        witness = wait.until(lambda d: d.execute_script("""
                            const videos=[...document.querySelectorAll('.teaser')];
                            return videos.length===3 && videos.every(v=>v.currentTime>40.15 && !v.paused) &&
                              videos.map(v=>({hasBox:v.getBoundingClientRect().width>0,
                                rendered:v.checkVisibility({opacityProperty:true,visibilityProperty:true,contentVisibilityAuto:true})}));
                        """))
                        assert witness[:2] == [{"hasBox": True, "rendered": False}] * 2, witness
                        assert witness[2]["rendered"] is False, witness
                        wake()
                        time.sleep(1.1)
                        assert not ledger(), "decoded CSS-hidden previews created a History row"
                        wait.until(lambda d: d.find_element(By.ID, "play")).send_keys(Keys.ENTER)
                        wait.until(lambda d: d.execute_script("return document.querySelector('#feature').currentTime>0.1;"))
                        wake()
                        rows = wait.until(lambda d: (rows if len(rows := ledger()) == 1 else False))
                        assert rows[0]["startedOnly"] is True
                        assert rows[0]["state"]["url"] == origin + "/rendered"
                        assert rows[0]["state"]["position"] < 8, rows
                        original_id = rows[0]["id"]
                        first_session = next(session for session in ledger(full=True)["sessions"]
                                             if session.get("occurrenceId") == original_id)
                        driver.set_context("chrome")
                        try:
                            restarted = driver.execute_async_script("""
                                const id=arguments[0], done=arguments[arguments.length-1];
                                (async()=>{
                                  const {AddonManager}=ChromeUtils.importESModule('resource://gre/modules/AddonManager.sys.mjs');
                                  const addon=await AddonManager.getAddonByID(id);
                                  if (!addon?.isActive) throw new Error('installed addon inactive');
                                  await addon.disable();
                                  const disabled=!addon.isActive;
                                  await addon.enable();
                                  return {disabled,enabled:addon.isActive};
                                })().then(done,error=>done({error:String(error)}));
                            """, ADDON)
                            assert restarted == {"disabled": True, "enabled": True}, restarted
                        finally:
                            driver.set_context("content")
                        navigate("/options.html#sites")
                        history_tab = driver.current_window_handle
                        wait.until(lambda d: d.execute_async_script("""
                            const done=arguments[arguments.length-1];
                            browser.scripting.getRegisteredContentScripts().then(v=>done(v.some(r=>r.id===arguments[0])));
                        """, pattern))
                        driver.switch_to.window(player_tab)
                        driver.get(origin + "/rendered")
                        wait.until(lambda d: d.execute_script("return document.querySelector('#feature').readyState>=2;"))
                        driver.execute_script("document.querySelector('#feature').currentTime=12;")
                        wait.until(lambda d: d.find_element(By.ID, "play")).send_keys(Keys.ENTER)
                        wait.until(lambda d: d.execute_script("return document.querySelector('#feature').currentTime>12.1;"))
                        wake()

                        def resumed_capture(_driver):
                            evidence = ledger(full=True)
                            assert [r["id"] for r in evidence["events"]] == [original_id]
                            return any(session.get("occurrenceId") == original_id and
                                       session["lastSeenAt"] > first_session["lastSeenAt"] and
                                       session["bestProgress"] >= 0.15 and session["lastPaused"] is False
                                       for session in evidence["sessions"])

                        wait.until(resumed_capture)
                        print(f"PASS installed Firefox {driver.capabilities['browserVersion']} video-rendered: "
                              "native browser Deny then Allow; three decoded CSS-hidden previews ignored; "
                              "visible feature produced one Started row; active progress resumed on that row after addon restart; "
                              "no jobs or receipts")
                        raise SystemExit(0)

                    wait.until(lambda d: d.find_element(By.ID, "play")).send_keys(Keys.ENTER)
                    wait.until(lambda d: d.execute_script("return document.querySelector('video').readyState >= 3;"))
                    wake()
                    before = wait.until(lambda d: (rows if len(rows := ledger()) == 1 else False))
                    original = before[0]
                    assert original["state"]["url"] == origin + "/old", original
                    driver.execute_script("""
                        history.pushState(null, '', '/next');
                        document.title='Next episode';
                        document.querySelector('meta').content='Next episode';
                    """)
                    wake()
                    time.sleep(1.1)
                    assert [r["id"] for r in ledger()] == [original["id"]], "title alone must not start"
                    driver.execute_script("""
                        document.title='Original episode';
                        document.querySelector('meta').content='Original episode';
                        document.querySelector('video').src='/new.webm';
                    """)
                    driver.find_element(By.ID, "play").send_keys(Keys.ENTER)
                    wait.until(lambda d: d.execute_script("return document.querySelector('video').readyState >= 3;"))
                    wake()
                    time.sleep(1.1)
                    assert [r["id"] for r in ledger()] == [original["id"]], "source alone must not start"
                    driver.execute_script("""
                        document.title='Next episode';
                        document.querySelector('meta').content='Next episode';
                    """)
                    wake()
                    after = wait.until(lambda d: (rows if len(rows := ledger()) == 2 else False))
                    by_route = {row["state"]["url"]:row for row in after}
                    assert by_route[origin + "/old"]["id"] == original["id"]
                    assert by_route[origin + "/next"]["state"]["rawTitle"] == "Next episode"
                    assert by_route[origin + "/next"]["id"] != original["id"]
                    if os.environ.get("E2_JOURNEY") == "video-permission":
                        original_ids = sorted(row["id"] for row in after)
                        before_revoke_activity = activity()
                        assert isinstance(before_revoke_activity["accepted"], int), before_revoke_activity

                        def tracking_access():
                            return driver.execute_async_script("""
                                const pattern=arguments[0], done=arguments[arguments.length-1];
                                Promise.all([
                                  browser.permissions.contains({origins:[pattern]}),
                                  browser.scripting.getRegisteredContentScripts(),
                                  browser.storage.local.get('trackedSiteIntent'),
                                ]).then(([permission,scripts,stored])=>done({
                                  permission,script:scripts.some(s=>s.id===pattern),
                                  intent:(stored.trackedSiteIntent??[]).includes(pattern),
                                }),error=>done({error:String(error)}));
                            """, pattern)

                        driver.switch_to.window(history_tab)
                        assert tracking_access() == {"permission": True, "script": True, "intent": True}
                        assert driver.execute_async_script("""
                            const done=arguments[arguments.length-1];
                            browser.permissions.remove({origins:[arguments[0]]}).then(done);
                        """, pattern), "real Firefox host permission removed"
                        wait.until(lambda _: tracking_access() == {
                            "permission": False, "script": False, "intent": False,
                        })
                        driver.switch_to.window(player_tab)
                        driver.execute_script("""
                            history.pushState(null, '', '/revoked');
                            document.title='After revocation';
                            document.querySelector('meta').content='After revocation';
                            document.querySelector('video').src='/old.webm';
                        """)
                        driver.find_element(By.ID, "play").send_keys(Keys.ENTER)
                        wait.until(lambda d: d.execute_script("return document.querySelector('video').readyState >= 3;"))
                        wake()
                        time.sleep(1.1)
                        assert sorted(row["id"] for row in ledger()) == original_ids
                        assert activity() == before_revoke_activity, "revoked playback renewed recorded activity"
                        assert driver.execute_script("""
                          return !document.querySelector('#omniscrobbler-toast-root[data-visible=true]');
                        """), "a revoked page exposed a late capture notice"

                        driver.switch_to.window(history_tab)
                        grant_fixture_permission(pattern)
                        assert tracking_access() == {"permission": True, "script": False, "intent": False}
                        driver.switch_to.window(player_tab)
                        wake()
                        time.sleep(1.1)
                        assert sorted(row["id"] for row in ledger()) == original_ids
                        print(f"PASS installed Firefox {driver.capabilities['browserVersion']} video-permission: "
                              "real revoke cleared intent and script; fixture regrant did not rearm capture; "
                              "two original occurrences and last activity kept; revoked notice hidden; no jobs or receipts")

                    print(f"PASS installed Firefox {driver.capabilities['browserVersion']} video-route: "
                          "decoded silent media; stale title/player suppressed separately; new occurrence; no jobs or receipts")
                finally:
                    server.shutdown()
                    task.join(timeout=10)
        raise SystemExit(0)

    if stats_read_journey:
        navigate("/options.html#history")
        wait.until(lambda _: state("ready"))
        holder = driver.current_window_handle
        def change_fixture(mode):
            assert driver.execute_async_script("""
              const mode=arguments[0], done=arguments[arguments.length-1];
              const open=indexedDB.open('omniscrobbler-ledger');
              open.onerror=()=>done(false);
              open.onsuccess=()=>{
                const db=open.result, names=['events','queue','receipts','sessions','meta'];
                const tx=db.transaction(names, mode==='inspect'?'readonly':'readwrite');
                const events=tx.objectStore('events'), meta=tx.objectStore('meta');
                const counts=names.slice(0,4).map(key=>tx.objectStore(key).count());
                let next;
                const row=(id,startedOnly)=>({
                  id,createdAt:Date.now(),status:'pending',attempts:0,delivered:{},startedOnly,
                  state:{connectorId:'generic-video',kind:'movie',rawTitle:'Stats fixture '+id,
                    url:'https://statistics.invalid/'+id,paused:false,
                    progress:startedOnly?0.2:1,capturedAt:Date.now()},
                });
                if(mode==='seed'){events.add(row('first-complete',false));events.add(row('only-started',true));}
                if(mode==='add')events.add(row('second-complete',false));
                if(mode==='clear')events.clear();
                if(mode!=='inspect'){
                  const current=meta.get('revision');
                  current.onsuccess=()=>{next=current.result.value+1;meta.put({key:'revision',value:next});};
                }
                tx.onabort=()=>{db.close();done(false);};
                tx.oncomplete=()=>{
                  db.close();
                  if(mode==='add'||mode==='clear'){
                    const channel=new BroadcastChannel('omniscrobbler-ledger');
                    channel.postMessage({revision:next});channel.close();
                  }
                  done(mode==='inspect'?counts.map(item=>item.result):true);
                };
              };
            """, mode) == ([3,0,0,0] if mode=="inspect" else True)

        change_fixture("seed")
        assert driver.execute_async_script("""
            const done=arguments[arguments.length-1], open=indexedDB.open('omniscrobbler-ledger');
            open.onerror=()=>done(false);
            open.onsuccess=()=>{
              const db=open.result, tx=db.transaction('events','readwrite'), store=tx.objectStore('events');
              const until=performance.now()+10000;
              let active=true,announced=false;
              window.finishStatsFixture=()=>{active=false;};
              function keep(){
                const request=store.get('first-complete');
                request.onsuccess=()=>{
                  if(!announced){announced=true;done(true);}
                  if(active&&performance.now()<until)keep();
                };
              }
              tx.oncomplete=()=>db.close();
              tx.onabort=()=>{db.close();if(!announced)done(false);};
              keep();
            };
        """) is True
        navigate("/options.html#stats")
        stats_tab = driver.current_window_handle
        section = "//section[h2[normalize-space()='Activity']]"
        def board():
            return driver.find_element(By.XPATH, section)
        def figures():
            return [value.text for value in board().find_elements(By.CSS_SELECTOR, ".tile .value")]
        try:
            wait.until(lambda _: board())
            shown = board().text
            assert "Reading local activity" in shown and "Nothing scrobbled yet" not in shown, (
                "A pending read reported a false empty Stats page", shown)
            assert figures() == []
        finally:
            driver.switch_to.window(holder)
            driver.execute_script("window.finishStatsFixture()")
            driver.switch_to.window(stats_tab)
        wait.until(lambda _: figures()[:2] == ["2","1"])
        assert "Completed activity records: 1" in board().text
        assert driver.execute_script("""
            const original=IDBDatabase.prototype.transaction;
            IDBDatabase.prototype.transaction=function(names, mode, ...extra){
              const tx=original.call(this,names,mode,...extra);
              if(this.name==='omniscrobbler-ledger' && mode==='readonly' &&
                  Array.isArray(names) && names.length===4 && names.includes('events') &&
                  names.includes('receipts') && names.includes('queue') && names.includes('meta')){
                IDBDatabase.prototype.transaction=original;
                tx.addEventListener('abort',()=>{window.statsFixtureAbortConfirmed=true;},{once:true});
                queueMicrotask(()=>tx.abort());
              }
              return tx;
            };
            return true;
        """) is True
        driver.switch_to.window(holder)
        change_fixture("add")
        driver.switch_to.window(stats_tab)
        wait.until(lambda _: "Unable to refresh statistics" in board().text)
        assert driver.execute_script("return window.statsFixtureAbortConfirmed") is True
        assert not figures() and "Nothing scrobbled yet" not in board().text
        board().find_element(By.XPATH, ".//button[normalize-space()='Retry statistics']").send_keys(Keys.ENTER)
        assert driver.switch_to.active_element.get_property("textContent").strip() == "Activity"
        wait.until(lambda _: figures()[:2] == ["3","2"])
        assert "Completed activity records: 2" in board().text
        change_fixture("inspect")
        driver.switch_to.window(holder)
        change_fixture("clear")
        driver.switch_to.window(stats_tab)
        wait.until(lambda _: "Nothing scrobbled yet" in board().text and figures()[:2] == ["0","0"])
        assert driver.execute_async_script("""
          const done=arguments[arguments.length-1];
          browser.permissions.getAll().then(result=>done(result.origins));
        """) == []
        if archive:
            verify_served_package(driver, package_stamp["files"])
            assert verify_archive(archive, package_stamp, package_proof["sha"]) == package_proof
            print(json.dumps({**package_proof,"browserVersion":driver.capabilities["browserVersion"],
                "scope":"installed-stats-read-state","realPendingRead":True,"realAbort":True,
                "retryCounts":[3,2],"emptyAfterActualClear":True,"hostGrants":0}))
        print(f"PASS installed Firefox {driver.capabilities['browserVersion']} stats-read-state: "
              "no false zeros while pending or failed; retry read real counts; empty confirmed only after clear")
        raise SystemExit(0)

    if saved_matches_cross_tab:
        navigate("/options.html#preferences")
        fixture_one = "alias:v2:source%3Ayoutube%3Amovie%3Afixture-one"
        fixture_two = "not-media:v2:source%3Ayoutube%3Amovie%3Afixture-two"
        earlier = {"title": "Old fixture match", "kind": "movie", "ids": {"tmdb": 41}}
        later = {"title": "New fixture match", "kind": "movie", "ids": {"tmdb": 42}}

        def write(records):
            assert driver.execute_async_script("""
                const done=arguments[arguments.length-1];
                browser.storage.local.set(arguments[0]).then(()=>done(true),e=>done(String(e)));
            """, records) is True

        def pin(title, numeric_id):
            assert driver.execute_async_script("""
                const done=arguments[arguments.length-1], [title,id,decisionKey]=arguments;
                const open=indexedDB.open('omniscrobbler-ledger');
                open.onerror=()=>done(false);
                open.onsuccess=()=>{
                  const db=open.result, tx=db.transaction('meta','readwrite');
                  tx.objectStore('meta').put({key:'cs-105:graph',entries:[],pins:[{
                    decisionKey, lookup:{site:'source:youtube:movie:fixture-one',kind:'movie',title:'Fixture source'},
                    candidate:{key:JSON.stringify(['movie',null,[['tmdb',String(id)]]]),media:{title,kind:'movie',ids:{tmdb:id}}}
                  }]});
                  tx.oncomplete=()=>{db.close();done(true);};
                  tx.onerror=()=>{db.close();done(false);};
                };
            """, title, numeric_id, fixture_one) is True

        def stored_pins():
            return driver.execute_async_script("""
                const done=arguments[arguments.length-1], open=indexedDB.open('omniscrobbler-ledger');
                open.onerror=()=>done(null);
                open.onsuccess=()=>{
                  const db=open.result, tx=db.transaction('meta');
                  const op=tx.objectStore('meta').get('cs-105:graph');
                  tx.oncomplete=()=>{db.close();done((op.result?.pins??[]).map(p=>p.candidate.media.ids.tmdb));};
                  tx.onerror=()=>{db.close();done(null);};
                };
            """)

        def records():
            return driver.execute_async_script("""
                const done=arguments[arguments.length-1];
                browser.storage.local.get(arguments[0]).then(done,e=>done(String(e)));
            """, [fixture_one, fixture_two])

        def button(label):
            return wait.until(EC.element_to_be_clickable((By.XPATH, f"//button[normalize-space()='{label}']")))

        def expect_status(*messages):
            wait.until(lambda d: any(any(message in entry.text for message in messages)
                                    for entry in d.find_elements(By.CSS_SELECTOR, '[role=status],[role=alert]')))

        old_review = driver.current_window_handle
        write({fixture_one: earlier})
        pin("Old fixture graph match", 41)
        button("Review saved matches").click()
        wait.until(lambda d: any(b.get_attribute("aria-label") == "Forget Old fixture match"
                                 for b in d.find_elements(By.CSS_SELECTOR, 'button[aria-label]')))
        driver.find_element(By.CSS_SELECTOR, 'button[aria-label="Forget Old fixture match"]').click()
        navigate("/options.html#preferences")
        write({fixture_one: later})
        pin("New fixture graph match", 42)
        driver.switch_to.window(old_review)
        button("Forget decision").click()
        expect_status("Decision forgotten.", "Saved decisions changed since review.")
        assert records() == {fixture_one: later}, "stale Forget deleted the newer matching correction"
        assert stored_pins() == [42], "stale Forget deleted the linked replacement pin"
        expect_status("Saved decisions changed since review.")
        driver.find_element(By.CSS_SELECTOR, 'button[aria-label="Forget New fixture match"]').click()
        button("Forget decision").click()
        expect_status("Decision forgotten.")
        assert records() == {} and stored_pins() == []

        navigate("/options.html#preferences")
        write({fixture_one: later})
        button("Review saved matches").click()
        button("Reset matching decisions…").click()
        earlier_reset = driver.current_window_handle
        navigate("/options.html#preferences")
        write({fixture_two: True})
        driver.switch_to.window(earlier_reset)
        button("Clear all matching decisions").click()
        expect_status("Saved matching decisions cleared.", "Saved decisions changed since review.")
        assert records() == {fixture_one: later, fixture_two: True}, "stale Reset removed a new unreviewed decision"
        expect_status("Saved decisions changed since review.")
        button("Reset matching decisions…").click()
        button("Clear all matching decisions").click()
        expect_status("Saved matching decisions cleared.")
        assert records() == {}
        assert driver.execute_async_script("""
          const done=arguments[arguments.length-1], r=indexedDB.open('omniscrobbler-ledger');
          r.onerror=()=>done(false); r.onsuccess=()=>{
            const db=r.result, names=['queue','receipts','events'], tx=db.transaction(names), counts={};
            for(const name of names){const op=tx.objectStore(name).count();op.onsuccess=()=>counts[name]=op.result;}
            tx.oncomplete=()=>{db.close();browser.permissions.getAll().then(p=>done(names.every(n=>counts[n]===0)&&!(p.origins||[]).length),()=>done(false));};
          };
        """) is True
        if archive:
            verify_served_package(driver, package_stamp["files"])
        print(f"PASS installed Firefox {driver.capabilities['browserVersion']} saved-matches-cross-tab: "
              "stale single and bulk removals held; precise alias and pin removed after review; zero rows/delivery/grants")
        raise SystemExit(0)

    if library_private_edit:
        navigate("/options.html#library")
        assert driver.execute_async_script("""
            const done=arguments[arguments.length-1];
            const base={favourite:false,reminder:''};
            browser.storage.local.set({'personal-library':[
                {...base,key:'fixture-one',title:'Fixture One',note:'Private old note'},
                {...base,key:'fixture-two',title:'Fixture Two',note:'Original other note'},
            ]}).then(()=>done(true),()=>done(false));
        """) is True

        def button(name):
            return wait.until(lambda d: next((e for e in d.find_elements(
                By.XPATH, "//button[normalize-space()='" + name + "']") if e.is_enabled()), False))

        def edit(title):
            navigate("/options.html#library")
            wait.until(lambda d: d.find_element(
                By.XPATH, "//button[contains(@class,'title-row')]/strong[normalize-space()='" + title + "']")).click()
            button("Save personal details")
            return driver.current_window_handle

        def stored():
            return driver.execute_async_script("""
                const done=arguments[arguments.length-1];
                browser.storage.local.get('personal-library').then(s=>done(s['personal-library']??[]));
            """)

        def expected_notice(message):
            try:
                wait.until(lambda d: message in d.find_element(By.TAG_NAME, "body").text)
            except TimeoutException as error:
                alerts = [item.text for item in driver.find_elements(By.CSS_SELECTOR, "[role=alert]")]
                raise AssertionError(("Expected Library action confirmation", message, alerts)) from error

        def replace_note(value):
            box = driver.find_element(By.CSS_SELECTOR, "textarea[maxlength='2000']")
            box.send_keys(Keys.CONTROL, "a")
            box.send_keys(Keys.BACKSPACE)
            if value:
                box.send_keys(value)
            assert box.get_property("value") == value

        stale = edit("Fixture One")
        edit("Fixture One")
        button("Delete personal details").click()
        prompt = wait.until(EC.alert_is_present())
        assert prompt.text == "Delete the private details for this title?"
        prompt.accept()
        expected_notice("Personal details deleted.")
        assert [entry["key"] for entry in stored()] == ["fixture-two"]
        driver.switch_to.window(stale)
        driver.find_element(By.CSS_SELECTOR, "input[type=number][max='10']").send_keys("8")
        button("Save personal details").click()
        wait.until(lambda d: any("changed elsewhere" in e.text.lower() or "Saved on this device." in e.text
                                 for e in d.find_elements(By.CSS_SELECTOR, "[role=alert],[role=status]")))
        assert [entry["key"] for entry in stored()] == ["fixture-two"], "stale Save resurrected a deleted private note"
        expected_notice("These details changed elsewhere.")

        earlier = edit("Fixture Two")
        replace_note("Earlier saved edit")
        button("Save personal details").click()
        expected_notice("Saved on this device.")
        edit("Fixture Two")
        replace_note("Later kept edit")
        button("Save personal details").click()
        expected_notice("Saved on this device.")
        driver.switch_to.window(earlier)
        button("Undo personal detail change").click()
        wait.until(lambda d: any("changed elsewhere" in e.text.lower() or "restored" in e.text.lower()
                                 for e in d.find_elements(By.CSS_SELECTOR, "[role=alert],[role=status]")))
        assert stored()[0]["note"] == "Later kept edit", "stale Undo overwrote a newer saved note"
        expected_notice("These details changed elsewhere.")
        edit("Fixture Two")
        replace_note("")
        button("Save personal details").click()
        expected_notice("Saved on this device.")
        assert stored() == [], "clearing the last private detail did not remove it"
        button("Undo personal detail change").click()
        expected_notice("Personal details restored.")
        assert [(entry["key"], entry["note"]) for entry in stored()] == [("fixture-two", "Later kept edit")]
        button("Delete personal details").click()
        wait.until(EC.alert_is_present()).accept()
        expected_notice("Personal details deleted.")
        assert stored() == []
        button("Undo delete").click()
        expected_notice("Personal details restored.")
        assert [(entry["key"], entry["note"]) for entry in stored()] == [("fixture-two", "Later kept edit")]
        button("Clear personal details…").click()
        wait.until(EC.alert_is_present()).accept()
        expected_notice("Personal details cleared.")
        assert stored() == []
        button("Undo clear").click()
        expected_notice("Personal details restored.")
        assert [(entry["key"], entry["note"]) for entry in stored()] == [("fixture-two", "Later kept edit")]
        if archive:
            verify_served_package(driver, package_stamp["files"])
            print(json.dumps({"scope": "installed-library-private-edit", "browser": driver.capabilities["browserVersion"],
                              **package_proof}, sort_keys=True))
        print(f"PASS installed Firefox {driver.capabilities['browserVersion']} library-private-edit: "
              "stale Save did not resurrect a native deletion; stale Undo kept the latest note; "
              "valid Undo after Save, Delete and Clear restored it")
        raise SystemExit(0)

    if history_edit_review:
        from firefox_history_edit_review import run
        result = run(driver, wait, navigate, state)
        if result is not None:
            write_installed_policy_receipt("exact-firefox-zip-synthetic-history-edit-review", **result)
        elif not archive:
            raise AssertionError("The old behavior must be measured with a verified installed ZIP")
        raise SystemExit(0)

    if sites_first_use_reflow:
        from firefox_sites_first_use_reflow import run
        result = run(driver, wait, navigate)
        write_installed_policy_receipt("exact-firefox-zip-synthetic-sites-first-use-reflow", **result)
        raise SystemExit(0)

    if cleanup_rule_review:
        from firefox_cleanup_rule_review import run
        result = run(driver, wait, navigate)
        write_installed_policy_receipt("exact-firefox-zip-synthetic-cleanup-rule-review", **result)
        raise SystemExit(0)

    if debug_log_privacy:
        from firefox_debug_log_privacy import run
        result = run(driver, wait, navigate, debug_downloads)
        write_installed_policy_receipt("exact-firefox-zip-synthetic-debug-log-privacy", **result)
        raise SystemExit(0)

    if manual_history_draft:
        from firefox_manual_history_draft import run
        result = run(driver, wait, navigate)
        write_installed_policy_receipt("exact-firefox-zip-synthetic-manual-history-draft", **result)
        raise SystemExit(0)

    if learning_draft_recovery:
        from firefox_learning_draft_recovery import run
        result = run(driver, wait, navigate)
        write_installed_policy_receipt("exact-firefox-zip-synthetic-learning-draft-recovery", **result)
        raise SystemExit(0)

    if learning_delete_review:
        from firefox_learning_delete_review import run
        result = run(driver, wait, navigate)
        write_installed_policy_receipt("exact-firefox-zip-synthetic-learning-delete-review", **result)
        raise SystemExit(0)

    if library_private_delete_review:
        from firefox_library_private_delete_review import run
        result = run(driver, wait, navigate)
        write_installed_policy_receipt("exact-firefox-zip-synthetic-library-private-delete-review", **result)
        raise SystemExit(0)

    if library_link_review:
        from firefox_library_link_review import run
        result = run(driver, wait, navigate)
        write_installed_policy_receipt("exact-firefox-zip-synthetic-library-link-review", **result)
        raise SystemExit(0)

    if journal_progress_removal:
        from firefox_journal_progress_removal import run
        result = run(driver, wait, navigate)
        write_installed_policy_receipt("exact-firefox-zip-synthetic-journal-progress-removal", **result)
        raise SystemExit(0)

    if journal_progress_intent:
        from firefox_journal_progress_intent import run
        result = run(driver, wait, navigate)
        write_installed_policy_receipt("exact-firefox-zip-synthetic-journal-progress-intent", **result)
        raise SystemExit(0)

    if journal_work_form:
        from firefox_journal_work_form import run
        result = run(driver, wait, navigate)
        write_installed_policy_receipt("exact-firefox-zip-synthetic-journal-work-form", **result)
        raise SystemExit(0)

    if journal_relationship_review:
        from firefox_journal_relationship_review import run
        result = run(driver, wait, navigate)
        write_installed_policy_receipt("exact-firefox-zip-synthetic-journal-relationship-review", **result)
        raise SystemExit(0)

    if journal_session_review:
        from firefox_journal_session_review import run
        result = run(driver, wait, navigate)
        write_installed_policy_receipt("exact-firefox-zip-synthetic-journal-session-review", **result)
        raise SystemExit(0)

    if journal_bulk_review:
        from firefox_journal_bulk_review import run
        result = run(driver, wait, navigate)
        write_installed_policy_receipt("exact-firefox-zip-synthetic-journal-bulk-review", **result)
        raise SystemExit(0)

    if journal_activity_undo:
        from firefox_journal_activity_undo import run
        result = run(driver, wait, navigate)
        write_installed_policy_receipt("exact-firefox-zip-synthetic-journal-activity-undo", **result)
        raise SystemExit(0)

    if journal_edition_review:
        from firefox_journal_edition_review import run
        result = run(driver, wait, navigate)
        write_installed_policy_receipt("exact-firefox-zip-synthetic-journal-edition-review", **result)
        raise SystemExit(0)

    if cancel_review:
        from firefox_cancel_review import run
        result = run(driver, wait, navigate)
        write_installed_policy_receipt("exact-firefox-zip-synthetic-cancel-review", **result)
        raise SystemExit(0)

    if confirmation_review:
        from firefox_confirmation_review import run
        result = run(driver, wait, navigate)
        write_installed_policy_receipt("exact-firefox-zip-synthetic-confirmation-review", **result)
        raise SystemExit(0)

    if confirmation_policy:
        from firefox_confirmation_policy import run
        result = run(driver, wait, navigate, ADDON)
        if result is not None:
            write_installed_policy_receipt("exact-firefox-zip-synthetic-confirmation-policy", **result)
        elif not archive:
            raise AssertionError("The old behavior must be measured with a verified installed ZIP")
        raise SystemExit(0)

    if now_playing_policy:
        from firefox_now_playing_policy import run
        result = run(driver, wait, navigate, decide_native_host_prompt, ADDON)
        if result is not None:
            write_installed_policy_receipt("exact-firefox-zip-synthetic-now-playing-policy", **result)
        elif not archive:
            raise AssertionError("The old behavior must be measured with a verified installed ZIP")
        raise SystemExit(0)

    if completion_policy:
        from firefox_completion_policy import run
        result = run(driver, wait, navigate, decide_native_host_prompt, ADDON)
        if result is not None:
            write_installed_policy_receipt("exact-firefox-zip-synthetic-completion-lookup-policy", **result)
        elif not archive:
            raise AssertionError("The old behavior must be measured with a verified installed ZIP")
        raise SystemExit(0)

    if lookup_policy:
        from firefox_lookup_policy import run
        result = run(driver, wait, navigate, ADDON)
        if result is not None:
            write_installed_policy_receipt("exact-firefox-zip-synthetic-popup-lookup-policy", **result)
            print(f"PASS installed Firefox {driver.capabilities['browserVersion']} popup-lookup-policy: "
                  "real keyboard search, stopped fallback after Local only, explicit fresh search "
                  "verified both closed proxy controls, zero provider traffic or deliveries")
        elif not archive:
            raise AssertionError("The old behavior must be measured with a verified installed ZIP")
        raise SystemExit(0)

    if music_clear_review:
        from firefox_music_clear_review import run
        result = run(driver, wait, navigate)
        if result is not None:
            assert driver.execute_async_script("""
              const done=arguments[arguments.length-1], open=indexedDB.open('omniscrobbler-ledger');
              open.onerror=()=>done(false);
              open.onsuccess=()=>{
                const db=open.result, names=['events','sessions','queue','receipts'];
                const tx=db.transaction(names), rows=names.map(name=>tx.objectStore(name).count());
                tx.oncomplete=()=>{db.close();done(rows.every(row=>row.result===0));};
                tx.onabort=()=>{db.close();done(false);};
              };
            """) is True
            write_installed_policy_receipt("exact-firefox-zip-synthetic-music-clear-review", **result)
            print(f"PASS installed Firefox {driver.capabilities['browserVersion']} music-clear-review: "
                  "late and existing synthetic observations survived stale confirmation and cancel; "
                  "fresh counted deletion persisted while imported history and capture opt-out stayed intact")
        elif not archive:
            raise AssertionError("The old behavior must be measured with a verified installed ZIP")
        raise SystemExit(0)

    if site_policy_cross_tab:
        from firefox_site_policy_review import run
        result = run(driver, wait, navigate)
        if result is not None:
            write_installed_policy_receipt("exact-firefox-zip-synthetic-site-policy-review", **result)
            print(f"PASS installed Firefox {driver.capabilities['browserVersion']} site-policy-cross-tab: "
                  "stale save and remove and duplicate creation could not broaden Local only; "
                  "reviewed changes persisted and the separate port stayed local")
        elif not archive:
            raise AssertionError("The old behavior must be measured with a verified installed ZIP")
        raise SystemExit(0)

    if thresholds_cross_tab:
        from firefox_thresholds_concurrency import run
        result = run(driver, wait, navigate)
        if result is not None:
            write_installed_policy_receipt("exact-firefox-zip-synthetic-thresholds-concurrency", **result)
            print(f"PASS installed Firefox {driver.capabilities['browserVersion']} thresholds-cross-tab: "
                  "independent edits and exact fractions kept, conflicting save refused atomically, "
                  "explicit reload and corrected keyboard save persisted without capture or delivery")
        elif not archive:
            raise AssertionError("The old behavior must be measured with a verified installed ZIP")
        raise SystemExit(0)

    if blocklist_cross_tab:
        def open_editor():
            navigate("/options.html#preferences")
            summary = wait.until(lambda d: d.find_element(
                By.XPATH, "//summary[h2[normalize-space()='Blocked titles and sites']]"))
            summary.click()
            wait.until(lambda d: editor_button().is_enabled())
            return driver.current_window_handle

        def blocklist_section():
            return driver.find_element(By.XPATH, "//details[summary/h2[normalize-space()='Blocked titles and sites']]")

        def editor_button():
            return blocklist_section().find_element(By.XPATH, ".//button[normalize-space()='Save blocklist']")

        def replace_field(placeholder, text):
            field = blocklist_section().find_element(By.CSS_SELECTOR, "textarea[placeholder='" + placeholder + "']")
            field.clear()
            if text:
                field.send_keys(text)

        def save_with_message():
            editor_button().click()
            return wait.until(lambda _: next((e.text for e in blocklist_section().find_elements(
                By.CSS_SELECTOR, "[role=status],[role=alert]") if e.text), False))

        def stored_blocklist():
            return driver.execute_async_script("""
                const done=arguments[arguments.length-1];
                browser.storage.local.get('settings').then(s=>done(s.settings?.blocklist??null));
            """)

        stale = open_editor()
        fresh = open_editor()
        replace_field("twitch.tv", "private-media.invalid")
        assert save_with_message().startswith("Saved.")
        driver.switch_to.window(stale)
        replace_field("Trailer", "Trailer fixture")
        assert save_with_message().startswith("Saved.")
        expected = {"titles": ["Trailer fixture"], "sites": ["private-media.invalid"]}
        assert stored_blocklist() == expected, ("unrelated title edit removed a saved site block", stored_blocklist())

        first = open_editor()
        second = open_editor()
        replace_field("twitch.tv", "private-media.invalid\nfamily-media.invalid")
        assert save_with_message().startswith("Saved.")
        driver.switch_to.window(first)
        replace_field("Trailer", "A draft title")
        replace_field("twitch.tv", "alternate-media.invalid")
        notice = save_with_message()
        assert "Blocklist changed elsewhere" in notice, notice
        expected["sites"].append("family-media.invalid")
        assert stored_blocklist() == expected, "stale same-list edit modified either list"
        assert blocklist_section().find_element(By.CSS_SELECTOR, "textarea[placeholder='Trailer']").get_property(
            "value") == "A draft title", "conflict discarded the person's unsaved edit"
        driver.refresh()
        summary = wait.until(lambda d: d.find_element(
            By.XPATH, "//summary[h2[normalize-space()='Blocked titles and sites']]"))
        summary.click()
        wait.until(lambda d: editor_button().is_enabled())
        replace_field("twitch.tv", "private-media.invalid")
        assert save_with_message().startswith("Saved.")
        expected["sites"].pop()
        assert stored_blocklist() == expected, "intentional removal after review was not honored"
        if archive:
            verify_served_package(driver, package_stamp["files"])
            print(json.dumps({"scope": "installed-blocklist-cross-tab", "browser": driver.capabilities["browserVersion"],
                              **package_proof}, sort_keys=True))
        print(f"PASS installed Firefox {driver.capabilities['browserVersion']} blocklist-cross-tab: "
              "disjoint edits retained; conflicting updates rejected atomically; "
              "draft preserved; intentional removal after reloading persisted; no provider work")
        raise SystemExit(0)

    if os.environ.get("E2_JOURNEY") == "history-retention":
        navigate("/options.html#history")
        editor_tab = driver.current_window_handle
        wait.until(lambda d: state("ready"))

        def local_state(seed=False):
            return driver.execute_async_script("""
              const seed=arguments[0], done=arguments[arguments.length-1];
              const open=indexedDB.open('omniscrobbler-ledger');
              open.onerror=()=>done({error:'history database unavailable'});
              open.onsuccess=()=>{
                const db=open.result, stores=['events','queue','receipts','sessions','meta'];
                const tx=db.transaction(stores,seed?'readwrite':'readonly');
                const events=tx.objectStore('events');
                const before=Date.parse('2025-02-28T23:59:59Z');
                const manualId='manual-history-1c08e9e0-9423-4bc9-8fd4-70ea857c48d6';
                const record=(id, title, extra={})=>({
                  id, createdAt:before, status:'pending', attempts:0, delivered:{}, resolutionPending:false,
                  state:{connectorId:'generic',kind:'movie',rawTitle:title,url:'https://example.test/watch',
                    progress:1,paused:false,capturedAt:before}, ...extra,
                });
                if (seed) {
                  const manual=record(manualId,'Fixture manual history cleanup');
                  manual.manualDate='2025-02-28';
                  manual.createdAt=Date.parse('2025-03-01T01:30:00Z');
                  manual.state={...manual.state,connectorId:'manual-history',url:'',capturedAt:manual.createdAt};
                  for (const row of [
                    manual,
                    record('ordinary','Fixture local completion'),
                    record('boundary','Fixture exact cutoff',{createdAt:before+1000}),
                    record('verified','Fixture delivered',{status:'sent',delivered:{fixture:'ok'}}),
                    record('archive','Fixture archived receipt'),
                    record('queued','Fixture pending job'),
                    record('started','Fixture still watching',{startedOnly:true}),
                  ]) events.add(row);
                  tx.objectStore('queue').add({eventId:'queued',backendId:'fixture',status:'pending',
                    nextAttemptAt:Number.MAX_SAFE_INTEGER,attempts:0});
                  const receipt={eventId:'verified',backendId:'fixture',outcome:'ok',outcomeAt:before,attempts:1};
                  tx.objectStore('receipts').add(receipt);
                  tx.objectStore('meta').add({key:'cs-100:receipt:"archive":["fixture","disposable"]',
                    version:1,receipt:{...receipt,eventId:'archive',accountId:'disposable'}});
                }
                const requests=Object.fromEntries(stores.map(name=>[name,tx.objectStore(name).getAll()]));
                tx.onabort=()=>{db.close();done({error:'history inspection aborted'});};
                tx.oncomplete=()=>{db.close();done(Object.fromEntries(Object.entries(requests)
                  .map(([name,request])=>[name, request.result.filter(row=>name!=='meta'||row.key.startsWith('cs-100:receipt:'))])));};
              };
            """, seed)

        seeded = local_state(True)
        assert len(seeded["events"]) == 7 and len(seeded["queue"]) == len(seeded["receipts"]) == 1, seeded
        navigate("/options.html#preferences")
        cleanup_tab = driver.current_window_handle
        fold = "//details[summary[normalize-space()='Local History storage and cleanup']]"
        def button(title):
            return wait.until(lambda d: next((e for e in d.find_elements(
                By.XPATH, fold + "//button[normalize-space()='" + title + "']") if e.is_displayed() and e.is_enabled()), False))
        wait.until(lambda d: d.find_element(By.XPATH, fold + "/summary")).send_keys(Keys.ENTER)
        button("Check History storage").send_keys(Keys.ENTER)
        wait.until(lambda d: "7 History entries." in d.find_element(By.XPATH, fold).text)
        assert "storage estimate" in driver.find_element(By.XPATH, fold).text or "Browser estimate" in driver.find_element(By.XPATH, fold).text
        driver.execute_script("""
          const input=arguments[0]; input.value='2025-03-01';
          input.dispatchEvent(new Event('input',{bubbles:true}));
          input.dispatchEvent(new Event('change',{bubbles:true}));
        """, driver.find_element(By.XPATH, fold + "//input[@type='date']"))
        reviewed = '[aria-label="Reviewed local History entries"] li'
        original_title = "Fixture manual history cleanup"
        button("Preview local History cleanup").send_keys(Keys.ENTER)
        def preview_rows(d):
            rows = d.find_elements(By.CSS_SELECTOR, reviewed)
            return sorted((" ".join(e.text.split()) for e in rows))
        wait.until(lambda d: preview_rows(d) ==
                   sorted(["Fixture local completion 2025-02-28 Local capture", original_title + " 2025-02-28 Manual"]))
        assert local_state() == seeded, "Preview mutated the underlying database"

        driver.switch_to.window(editor_tab)
        driver.refresh()
        wait.until(lambda d: d.find_element(By.CSS_SELECTOR, '[aria-label="Edit manual entry for ' + original_title + '"]')).send_keys(Keys.ENTER)
        title = wait.until(lambda d: d.find_element(By.CSS_SELECTOR, '[aria-label="Manual title"]'))
        title.clear()
        title.send_keys("Fixture edited across settings tabs")
        wait.until(lambda d: d.find_element(By.XPATH, "//button[normalize-space()='Save manual entry']")).send_keys(Keys.ENTER)
        wait.until(lambda d: "Manual entry updated locally" in d.find_element(By.TAG_NAME, "body").text)
        edited = local_state()
        driver.switch_to.window(cleanup_tab)
        button("Permanently delete previewed entries").send_keys(Keys.ENTER)
        wait.until(lambda d: "Nothing was deleted" in d.find_element(By.XPATH, fold).text)
        assert local_state() == edited, "Stale preview removed a sibling or dependent record"

        button("Preview local History cleanup").send_keys(Keys.ENTER)
        wait.until(lambda d: "Fixture edited across settings tabs" in d.find_element(By.XPATH, fold).text)
        button("Permanently delete previewed entries").send_keys(Keys.ENTER)
        wait.until(lambda d: "Deleted 2 local History entries." in d.find_element(By.XPATH, fold).text)
        final = local_state()
        assert {row["id"] for row in final["events"]} == {"boundary", "started", "queued", "verified", "archive"}
        assert all(final[key] == seeded[key] for key in ("queue", "receipts", "sessions", "meta")), final
        driver.switch_to.window(editor_tab)
        driver.refresh()
        wait.until(lambda d: state("ready"))
        assert local_state() == final
        print(f"PASS installed Firefox {driver.capabilities['browserVersion']} history-retention: "
              "keyboard preview left all seven records intact, actual History edit in a second tab rejected stale batch, "
              "only two reviewed local rows removed; cutoff, Started, queue, active and archived receipts unchanged after reload")
        raise SystemExit(0)

    if history_civil_date_journey:
        assert package_proof is not None, "Civil date acceptance requires the exact installed release ZIP"
        navigate("/options.html#history")
        wait.until(lambda d: state("ready"))
        # Firefox has a native minimum window width. Use its own 200% page zoom
        # to exercise the same 360 CSS-pixel reflow as the visual comparison.
        driver.set_window_size(720, 900)
        driver.set_context("chrome")
        try:
            driver.execute_script("ZoomManager.setZoomForBrowser(gBrowser.selectedBrowser, 2);")
        finally:
            driver.set_context("content")
        wait.until(lambda d: d.execute_script("return innerWidth") == 360)
        assert driver.execute_script("return document.documentElement.scrollWidth <= innerWidth")
        assert driver.execute_script("return Intl.DateTimeFormat().resolvedOptions().timeZone") == "America/Los_Angeles"
        assert driver.execute_async_script("""
          const done=arguments[arguments.length-1], open=indexedDB.open('omniscrobbler-ledger');
          open.onerror=()=>done(false);
          open.onsuccess=()=>{
            const db=open.result, tx=db.transaction('events','readwrite'), store=tx.objectStore('events');
            function add(id, title, at, date){
              store.add({id,createdAt:at,status:'pending',attempts:0,delivered:{},
                ...(date?{manualDate:date}:{}),
                state:{connectorId:date?'manual-history':'generic-video',kind:'movie',rawTitle:title,
                       url:date?'':'https://calendar-acceptance.invalid/watch',progress:1,paused:false,capturedAt:at}});
            }
            const india=Date.UTC(2026,0,10,6,30), pacific=Date.UTC(2026,0,10,22);
            add('manual-history-12345678-0000-4000-8000-000000000001','Manual January 10',india,'2026-01-10');
            add('manual-history-12345678-0000-4000-8000-000000000002','Manual January 11',pacific,'2026-01-11');
            add('local-jan09','Captured January 9 locally',india);
            add('local-jan10','Captured January 10 locally',pacific);
            tx.onabort=()=>{db.close();done(false);};
            tx.oncomplete=()=>{db.close();done(true);};
          };
        """) is True
        driver.refresh()
        known = {"Manual January 10", "Manual January 11", "Captured January 9 locally", "Captured January 10 locally"}
        def titles():
            return set(driver.execute_script("""
              return [...document.querySelectorAll('li .title')].filter(e=>e.getClientRects().length)
                .map(e=>e.textContent.trim());
            """))
        wait.until(lambda d: titles() == known)
        assert driver.execute_script("""
          const id='Manual January 10';
          const item=[...document.querySelectorAll('li .title')].find(e=>e.textContent.trim()===id)?.closest('li');
          return item?.querySelector('time')?.dateTime;
        """) == "2026-01-10"
        def filter_dates(first, last):
            driver.execute_script("""
              const fields=['Filter history from date','Filter history to date'].map(label=>
                document.querySelector('input[aria-label="'+label+'"]'));
              fields.forEach((field,i)=>{
                field.value=arguments[i];
                field.dispatchEvent(new Event('input',{bubbles:true}));
              });
            """, first, last)
        filter_dates("2026-01-10", "2026-01-10")
        wait.until(lambda d: titles() == {"Manual January 10", "Captured January 10 locally"})
        filter_dates("2026-01-11", "")
        wait.until(lambda d: titles() == {"Manual January 11"})
        filter_dates("", "2026-01-09")
        wait.until(lambda d: titles() == {"Captured January 9 locally"})
        filter_dates("", "")
        wait.until(lambda d: titles() == known)
        assert driver.execute_async_script("""
          const done=arguments[arguments.length-1];
          browser.permissions.getAll().then(v=>done(v.origins??[]),()=>done(null));
        """) == []
        assert driver.execute_async_script("""
          const done=arguments[arguments.length-1], open=indexedDB.open('omniscrobbler-ledger');
          open.onerror=()=>done(null);
          open.onsuccess=()=>{
            const db=open.result,names=['events','queue','receipts','sessions'],tx=db.transaction(names);
            const counts=names.map(n=>tx.objectStore(n).count());
            tx.oncomplete=()=>{db.close();done(counts.map(r=>r.result));};
            tx.onabort=()=>{db.close();done(null);};
          };
        """) == [4,0,0,0]
        verify_served_package(driver, package_stamp["files"])
        assert verify_archive(archive, package_stamp, package_proof["sha"]) == package_proof
        print(json.dumps({**package_proof, "browserVersion":driver.capabilities["browserVersion"],
            "cssViewport":360,"browserTimezone":"America/Los_Angeles","manualCivilDay":True,
            "capturesUseLocalDay":True,"oneSidedRanges":True,
            "eventsUnchanged":4,"queueRows":0,"receiptRows":0,"grants":0}))
        print(f"PASS installed Firefox {driver.capabilities['browserVersion']} history-civil-date: "
              "displayed manual civil dates survive timezone changes; captured rows stay local-time filtered")
        raise SystemExit(0)

    if os.environ.get("E2_JOURNEY") == "history-query":
        old = os.environ.get("EXPECT_OLD_HISTORY_QUERY") == "1"
        navigate("/options.html#history")
        wait.until(lambda d: state("ready"))
        holder = driver.current_window_handle
        assert driver.execute_async_script("""
          const done=arguments[arguments.length-1], now=Date.now(), open=indexedDB.open('omniscrobbler-ledger');
          open.onerror=()=>done(false);
          open.onsuccess=()=>{
            const db=open.result, tx=db.transaction('events','readwrite'), store=tx.objectStore('events');
            for(let i=0;i<53;i++){
              const id='query-'+i, title=i===1?'Teal current only':'Copper archive '+i, at=now+i;
              store.add({id,createdAt:at,attempts:0,status:'pending',delivered:{},destinationIds:[],
                state:{connectorId:'generic-video',kind:i===1?'show':'movie',rawTitle:title,
                  url:'https://example.invalid/'+id,creator:i===1?'Matched fixture creator':undefined,
                  progress:1,paused:false,capturedAt:at}});
            }
            tx.onabort=()=>{db.close();done(false);};
            tx.oncomplete=()=>{db.close();done(true);};
          };
        """) is True

        def hold_events():
            # Delay actual overlapping IndexedDB reads in a second tab. Do not patch the app's
            # normal read implementation or use a second, unrelated database as a stand-in.
            assert driver.execute_async_script("""
              const done=arguments[arguments.length-1], open=indexedDB.open('omniscrobbler-ledger');
              open.onerror=()=>done(false);
              open.onsuccess=()=>{
                const db=open.result, tx=db.transaction('events','readwrite'), store=tx.objectStore('events');
                const until=performance.now()+8000;
                let active=true, announced=false;
                window.releaseHistoryFixture=()=>{active=false;};
                function keep(){
                  const req=store.get('query-1');
                  req.onsuccess=()=>{
                    if(!announced){announced=true;done(true);}
                    if(active && performance.now()<until)keep();
                  };
                }
                tx.onabort=()=>{db.close();if(!announced)done(false);};
                tx.oncomplete=()=>db.close();
                keep();
              };
            """) is True

        def release_events(watching):
            driver.switch_to.window(holder)
            driver.execute_script("window.releaseHistoryFixture()")
            driver.switch_to.window(watching)

        def body():
            return driver.find_element(By.TAG_NAME, "body").text

        def control(name):
            return wait.until(lambda d: d.find_element(By.XPATH, "//button[normalize-space()='" + name + "']"))

        def labels():
            return driver.execute_script("""
              return [...document.querySelectorAll('li .title')].filter(e=>e.getClientRects().length)
                .map(e=>e.textContent.trim());
            """)

        hold_events()
        navigate("/options.html#history")
        viewing = driver.current_window_handle
        search = wait.until(lambda d: d.find_element(By.CSS_SELECTOR, '[aria-label="Filter history by title"]'))
        if old:
            assert "No scrobbles yet" in body(), "old artifact did not expose the false empty state"
        else:
            assert "Loading History" in body() and "No scrobbles yet" not in body()
            assert not labels()
        release_events(viewing)
        wait.until(lambda d: len(labels()) == 50 and "53 total" in body())
        control("Next").send_keys(Keys.ENTER)
        wait.until(lambda d: len(labels()) == 3 and "page 2" in body())
        assert "Teal current only" in labels()
        control("Prev").send_keys(Keys.ENTER)
        wait.until(lambda d: len(labels()) == 50 and "page 1" in body())

        driver.switch_to.window(holder)
        hold_events()
        driver.switch_to.window(viewing)
        search.send_keys("Copper")
        search.send_keys(Keys.CONTROL, "a")
        search.send_keys("Teal")
        if old:
            assert len(labels()) == 50 and control("Next").is_enabled(), (
                "old completed page was not still actionable under a different search")
            release_events(viewing)
            wait.until(lambda d: labels() == ["Teal current only"])
            print(f"RED installed Firefox {driver.capabilities['browserVersion']} history-query: "
                  "pending startup claimed no scrobbles for 53 saved rows; a new query still exposed "
                  "50 unrelated old rows and their enabled Next control")
            raise SystemExit(0)

        assert "Loading History" in body() and "Nothing matches" not in body()
        assert not labels(), "the previous query is not the new query's result"
        assert not any(e.is_enabled() for e in driver.find_elements(By.XPATH, "//button[normalize-space()='Next']"))
        assert driver.switch_to.active_element.get_attribute("aria-label") == "Filter history by title"
        release_events(viewing)
        wait.until(lambda d: labels() == ["Teal current only"])

        # Force one browser AbortError on a readonly History transaction, then restore the
        # prototype immediately. The Retry control must re-read the same query and no fixture writes.
        assert driver.execute_script("""
          const original=IDBDatabase.prototype.transaction;
          IDBDatabase.prototype.transaction=function(names, mode, ...rest){
            const tx=original.call(this,names,mode,...rest);
            if(this.name==='omniscrobbler-ledger' && mode==='readonly'
                && (names==='events'||(names.length===1 && names[0]==='events'))){
              IDBDatabase.prototype.transaction=original;
              queueMicrotask(()=>tx.abort());
              tx.addEventListener('abort',()=>{window.historyFixtureDidAbort=true;},{once:true});
            }
            return tx;
          };
          return true;
        """) is True
        search.send_keys(Keys.CONTROL, "a")
        search.send_keys("p")  # One input event; matches Copper but not Teal.
        wait.until(lambda d: "Could not load History" in body())
        assert driver.execute_script("return window.historyFixtureDidAbort") is True
        assert not labels() and "No scrobbles yet" not in body() and "Nothing matches" not in body()
        control("Retry loading History").send_keys(Keys.ENTER)
        wait.until(lambda d: len(labels()) == 50 and "53 total" in body())
        assert all(label.startswith("Copper archive ") for label in labels())

        search.send_keys(Keys.CONTROL, "a")
        search.send_keys("no matching fixture")
        wait.until(lambda d: "Nothing matches that filter." in body())
        assert "No scrobbles yet" not in body()
        control("Clear filters").send_keys(Keys.ENTER)
        wait.until(lambda d: len(labels()) == 50 and "53 total" in body())
        assert driver.switch_to.active_element.get_attribute("aria-label") == "Filter history by title"
        # Same-event-loop title/source burst deterministically exercises coalescing.
        # Count real events-store reads without mocking their data or results.
        assert driver.execute_script("""
          const original=IDBDatabase.prototype.transaction;
          window.historyFixtureReads=0;
          window.teardownHistoryFixtureProbe=()=>{IDBDatabase.prototype.transaction=original;};
          IDBDatabase.prototype.transaction=function(names, mode, ...rest){
            if(this.name==='omniscrobbler-ledger' && mode==='readonly'
                && (names==='events'||(names.length===1 && names[0]==='events')))
              window.historyFixtureReads++;
            return original.call(this,names,mode,...rest);
          };
          function type(label, value){
            const el=document.querySelector('[aria-label="'+label+'"]');
            el.value=value;
            el.dispatchEvent(new Event('input',{bubbles:true}));
          }
          type('Filter history by title','Copper');
          type('Filter history by source','missing-source');
          type('Filter history by title','Matched fixture creator');
          type('Filter history by source','example.invalid');
          return window.historyFixtureReads;
        """) == 0
        assert "Loading History" in body() and not labels()
        wait.until(lambda d: labels() == ["Teal current only"])
        assert driver.execute_script("""
          window.teardownHistoryFixtureProbe();
          return window.historyFixtureReads;
        """) == 3, "one page/count/recent query batch, not one batch per input"
        control("Clear filters").send_keys(Keys.ENTER)
        wait.until(lambda d: len(labels()) == 50 and "53 total" in body())
        kind = driver.find_element(By.CSS_SELECTOR, '[aria-label="Media type"]')
        kind.send_keys(Keys.HOME, Keys.ARROW_DOWN, Keys.ARROW_DOWN, Keys.ENTER)
        wait.until(lambda d: labels() == ["Teal current only"])
        assert driver.execute_async_script("""
          const done=arguments[arguments.length-1], open=indexedDB.open('omniscrobbler-ledger');
          open.onerror=()=>done(null);
          open.onsuccess=()=>{
            const db=open.result, stores=['events','queue','receipts'], tx=db.transaction(stores);
            const counts=stores.map(name=>tx.objectStore(name).count());
            tx.oncomplete=()=>{db.close();done(counts.map(req=>req.result));};
            tx.onabort=()=>{db.close();done(null);};
          };
        """) == [53, 0, 0]
        print(f"PASS installed Firefox {driver.capabilities['browserVersion']} history-query: "
              "no false empty/old page during genuine IndexedDB blocking; keyboard pagination and "
              "coalesced title/creator/source filters; recoverable read abort, genuine no-match and unchanged ledger/delivery")
        raise SystemExit(0)

    if history_clear_journey or single_history_delete:
        old = os.environ.get("EXPECT_OLD_UNFENCED_CLEAR") == "1"
        navigate("/options.html#history")
        wait.until(lambda d: state("ready"))
        clearing = driver.current_window_handle
        assert driver.execute_async_script("""
          const done=arguments[arguments.length-1], now=Date.now();
          const open=indexedDB.open('omniscrobbler-ledger');
          open.onerror=()=>done(false);
          open.onsuccess=()=>{
            const db=open.result, tx=db.transaction(['events','queue','receipts','sessions','meta'],'readwrite');
            const events=tx.objectStore('events'), meta=tx.objectStore('meta');
            const row=(id,title,status,delivered)=>({
              id,createdAt:now,attempts:0,status,delivered,destinationIds:['simkl'],
              state:{connectorId:'generic-video',kind:'movie',rawTitle:title,
                url:'https://example.invalid/'+id,progress:1,paused:false,capturedAt:now},
            });
            events.add(row('clear-queued','Fixture queued before clear','queued',{}));
            events.add(row('clear-accepted','Fixture accepted before clear','sent',{simkl:'ok'}));
            tx.objectStore('queue').add({eventId:'clear-queued',backendId:'simkl',
              status:'pending',nextAttemptAt:now+86400000,attempts:0,accountId:'synthetic-disconnected'});
            tx.objectStore('receipts').add({eventId:'clear-accepted',backendId:'simkl',
              outcome:'ok',attempts:1,outcomeAt:now,accountId:'synthetic-disconnected'});
            tx.objectStore('sessions').add({key:'clear-session',occurrenceId:'clear-queued',
              scrobbled:false,lastSeenAt:now});
            tx.objectStore('sessions').add({key:'unrelated-session',occurrenceId:'unrelated',
              scrobbled:false,lastSeenAt:now});
            const revision=meta.get('revision');
            revision.onsuccess=()=>meta.put({key:'revision',value:revision.result.value+1});
            tx.onabort=()=>{db.close();done(false);};
            tx.oncomplete=()=>{db.close();done(true);};
          };
        """) is True
        assert driver.execute_async_script("""
          const done=arguments[arguments.length-1];
          browser.storage.local.set({'fixture-journal-sentinel':true}).then(()=>done(true));
        """) is True
        driver.refresh()

        def control(name):
            return wait.until(lambda d: d.find_element(By.XPATH, "//button[normalize-space()='" + name + "']"))

        def snapshot():
            return driver.execute_async_script("""
              const done=arguments[arguments.length-1], open=indexedDB.open('omniscrobbler-ledger');
              open.onerror=()=>done(null);
              open.onsuccess=()=>{
                const db=open.result, stores=['events','queue','receipts','sessions'];
                const tx=db.transaction(stores);
                const rows=stores.map(name=>tx.objectStore(name).getAll());
                tx.onabort=()=>{db.close();done(null);};
                tx.oncomplete=()=>{db.close();done(Object.fromEntries(stores.map((name,i)=>[name,rows[i].result])));};
              };
            """)

        def text():
            return driver.find_element(By.TAG_NAME, "body").text

        if single_history_delete:
            # Native History keyboard action; the second tab creates a deterministic
            # queued transaction just before the first tab can refresh its rendered row.
            def delete_title(title):
                button = wait.until(lambda d: d.find_element(
                    By.CSS_SELECTOR, 'button[aria-label="Delete ' + title + '"]'))
                driver.execute_script("arguments[0].focus();", button)
                driver.switch_to.active_element.send_keys(Keys.ENTER)

            navigate("/options.html#history")
            editor = driver.current_window_handle
            assert editor != clearing
            assert driver.execute_async_script("""
              const done=arguments[arguments.length-1], now=Date.now();
              const open=indexedDB.open('omniscrobbler-ledger');
              open.onerror=()=>done(false);
              open.onsuccess=()=>{
                const db=open.result, tx=db.transaction(['queue','meta'],'readwrite');
                const queue=tx.objectStore('queue'), job=queue.get(['clear-queued','simkl']);
                job.onsuccess=()=>{
                  if (job.result?.accountId!=='synthetic-disconnected' || job.result.status!=='pending')
                    return tx.abort();
                  // Leave the event's optimistic summary unchanged. The actual claim is the authority.
                  queue.put({...job.result,status:'inflight',attempts:1,
                    claimToken:'synthetic-single-delete',claimedAt:now});
                };
                const meta=tx.objectStore('meta'), revision=meta.get('revision');
                revision.onsuccess=()=>meta.put({key:'revision',value:revision.result.value+1});
                tx.onabort=()=>{db.close();done(false);};
                tx.oncomplete=()=>{db.close();done(true);};
              };
            """) is True
            claimed = snapshot()
            assert claimed["queue"][0]["claimToken"] == "synthetic-single-delete"
            driver.switch_to.window(clearing)
            delete_title("Fixture queued before clear")
            if os.environ.get("EXPECT_ERASED_SINGLE_CLAIM") == "1":
                assert package_proof
                wait.until(lambda d: not snapshot()["queue"])
                deleted = snapshot()
                assert [len(deleted[name]) for name in ("events", "queue", "receipts")] == [1, 0, 1]
                assert next(r for r in deleted["sessions"] if r["key"]=="clear-session")["scrobbled"]
                print(f"RED installed Firefox {driver.capabilities['browserVersion']}: direct History "
                      "Delete erased the active claim and occurrence before its outcome could be recorded")
                raise SystemExit(0)

            wait.until(lambda d: "A delivery for this entry is still in progress" in text())
            assert snapshot() == claimed, "denied deletion modified the active claim or occurrence"
            driver.switch_to.window(editor)
            assert driver.execute_async_script("""
              const done=arguments[arguments.length-1], now=Date.now();
              const open=indexedDB.open('omniscrobbler-ledger');
              open.onerror=()=>done(false);
              open.onsuccess=()=>{
                const db=open.result, tx=db.transaction(['events','queue','receipts','meta'],'readwrite');
                const events=tx.objectStore('events'), record=events.get('clear-queued');
                const queue=tx.objectStore('queue'), claim=queue.get(['clear-queued','simkl']);
                claim.onsuccess=()=>{
                  if (claim.result?.claimToken!=='synthetic-single-delete') return tx.abort();
                  queue.delete(['clear-queued','simkl']);
                  tx.objectStore('receipts').add({eventId:'clear-queued',backendId:'simkl',
                    outcome:'uncertain',attempts:1,outcomeAt:now,accountId:'synthetic-disconnected'});
                };
                record.onsuccess=()=>{
                  if (!record.result) return tx.abort();
                  events.put({...record.result,status:'failed',delivered:{simkl:'uncertain'},
                    state:{...record.result.state,rawTitle:'Fixture outcome recorded in other tab'}});
                };
                const meta=tx.objectStore('meta'), revision=meta.get('revision');
                revision.onsuccess=()=>meta.put({key:'revision',value:revision.result.value+1});
                tx.onabort=()=>{db.close();done(false);};
                tx.oncomplete=()=>{db.close();done(true);};
              };
            """) is True
            changed = snapshot()
            assert len(changed["receipts"]) == 2 and not changed["queue"]
            driver.switch_to.window(clearing)
            delete_title("Fixture queued before clear")
            wait.until(lambda d: "This entry changed. Review it before deleting." in text())
            wait.until(lambda d: "Fixture outcome recorded in other tab" in text())
            assert snapshot() == changed, "stale row click discarded the newer delivery outcome"
            delete_title("Fixture outcome recorded in other tab")
            wait.until(lambda d: "History entry deleted from this browser." in text())
            wait.until(lambda d: "Fixture outcome recorded in other tab" not in text())
            assert driver.execute_script("""
              return document.activeElement === [...document.querySelectorAll('h2')]
                .find(h => h.textContent.trim() === 'History');
            """), driver.execute_script("""
              return {tag:document.activeElement?.tagName, role:document.activeElement?.getAttribute('role'),
                active:document.activeElement?.getAttribute('aria-label')};
            """)
            final = snapshot()
            assert [r["id"] for r in final["events"]] == ["clear-accepted"]
            assert final["receipts"] == claimed["receipts"] and not final["queue"]
            sessions = {r["key"]: r for r in final["sessions"]}
            assert sessions["clear-session"]["scrobbled"]
            assert sessions["unrelated-session"] == next(
                r for r in claimed["sessions"] if r["key"] == "unrelated-session")
            driver.refresh()
            wait.until(lambda d: "Fixture accepted before clear" in text())
            assert snapshot() == final
            assert driver.execute_async_script("""
              const done=arguments[arguments.length-1];
              Promise.all([browser.permissions.getAll(),browser.scripting.getRegisteredContentScripts()])
                .then(([p,s])=>done(!p.origins.length && !s.length));
            """) is True
            write_installed_policy_receipt(
                "exact-firefox-zip-synthetic-single-history-delete",
                delivery_receipts=len(final["receipts"]), lateActiveClaimPreserved=True,
                staleOutcomePreserved=True, freshLocalDelete=True, closedLinkedCheckpoint=True,
                unrelatedReceiptPreserved=True, unrelatedCheckpointPreserved=True, noHostGrants=True,
                syntheticReceiptRows=len(final["receipts"]),
            )
            print(f"PASS installed Firefox {driver.capabilities['browserVersion']} history-delete-claim: "
                  "authoritative active claim and stale outcome preserved; fresh keyboard deletion "
                  "removed only reviewed local occurrence, closed its checkpoint and survived reload")
            raise SystemExit(0)

        control("Delete all…").send_keys(Keys.ENTER)
        wait.until(lambda d: "Delete all 2" in text())
        before = snapshot()
        assert [len(before[name]) for name in ("events", "queue", "receipts", "sessions")] == [2, 1, 1, 2]
        if not old:
            assert "1 pending delivery" in text() and "1 current receipt" in text()
            assert driver.switch_to.active_element.text == "Cancel"
        navigate("/options.html#history")
        editor = driver.current_window_handle
        assert editor != clearing
        control("Add manual entry").send_keys(Keys.ENTER)
        wait.until(lambda d: d.find_element(By.CSS_SELECTOR, '[aria-label="Manual title"]')).send_keys(
            "Fixture newly saved in another tab")
        control("Save manual entry").send_keys(Keys.ENTER)
        wait.until(lambda d: "Manual entry saved locally." in text())
        added = snapshot()
        assert len(added["events"]) == 3
        assert all(added[name] == before[name] for name in ("queue", "receipts", "sessions"))
        driver.switch_to.window(clearing)
        if not old:
            assert "Delete all 2" in text(), "live count must not replace confirmed scope"
        control("Yes, delete all").send_keys(Keys.ENTER)
        if old:
            wait.until(lambda d: not snapshot()["events"])
            print(f"RED installed Firefox {driver.capabilities['browserVersion']} history-clear-confirmation: "
                  "an open two-row confirmation also deleted a later entry saved in another History tab")
            raise SystemExit(0)

        wait.until(lambda d: "History or delivery changed. Nothing was deleted." in text())
        assert snapshot() == added, "stale clear rewrote History or delivery evidence"
        wait.until(lambda d: d.switch_to.active_element.text == "Delete all…")

        def set_fixture_claim(active):
            # Model the local claim transaction in the second tab, not any provider call.
            driver.switch_to.window(editor)
            try:
                return driver.execute_async_script("""
                  const active=arguments[0], done=arguments[arguments.length-1];
                  const open=indexedDB.open('omniscrobbler-ledger');
                  open.onerror=()=>done(false);
                  open.onsuccess=()=>{
                    const db=open.result, tx=db.transaction(['events','queue','meta'],'readwrite');
                    const jobs=tx.objectStore('queue'), events=tx.objectStore('events');
                    const job=jobs.get(['clear-queued','simkl']), event=events.get('clear-queued');
                    tx.onabort=()=>{db.close();done(false);};
                    tx.oncomplete=()=>{db.close();done(true);};
                    job.onsuccess=()=>{
                      const row=job.result;
                      if (row?.accountId!=='synthetic-disconnected' ||
                          row.status!==(active?'pending':'inflight')) {tx.abort();return;}
                      if (active) jobs.put({...row,status:'inflight',attempts:1,
                        claimToken:'synthetic-history-clear',claimedAt:Date.now()});
                      else {
                        const {claimToken,claimedAt,...rest}=row;
                        jobs.put({...rest,status:'pending'});
                      }
                    };
                    event.onsuccess=()=>{
                      const row=event.result;
                      if (!row || row.status!=='queued') {tx.abort();return;}
                      events.put({...row,delivered:active?{simkl:'inflight'}:{}});
                    };
                    const meta=tx.objectStore('meta'), revision=meta.get('revision');
                    revision.onsuccess=()=>meta.put({key:'revision',value:revision.result.value+1});
                  };
                """, active)
            finally:
                driver.switch_to.window(clearing)

        # Show just one History result. The review covers the whole local ledger.
        driver.find_element(By.CSS_SELECTOR, 'input[placeholder^="Filter by title"]').send_keys(
            "Fixture accepted before clear")
        wait.until(lambda d: [el.text for el in d.find_elements(By.CSS_SELECTOR, "li .main .title")]
                   == ["Fixture accepted before clear"])
        control("Delete all…").send_keys(Keys.ENTER)
        wait.until(lambda d: "Delete all 3" in text() and "including entries hidden by filters" in text())
        assert driver.switch_to.active_element.text == "Cancel"
        assert set_fixture_claim(True) is True
        claimed = snapshot()
        assert len(claimed["events"]) == 3 and len(claimed["receipts"]) == 1
        assert claimed["queue"][0]["status"] == "inflight"
        assert claimed["queue"][0]["claimToken"] == "synthetic-history-clear"
        control("Yes, delete all").send_keys(Keys.ENTER)
        wait.until(lambda d: "History or delivery changed. Nothing was deleted." in text())
        assert snapshot() == claimed, "late claim or reviewed History was lost"
        wait.until(lambda d: d.switch_to.active_element.text == "Delete all…")
        control("Delete all…").send_keys(Keys.ENTER)
        wait.until(lambda d: "Wait for in-progress deliveries to finish or recover" in text())
        assert not control("Yes, delete all").is_enabled() and snapshot() == claimed
        assert driver.switch_to.active_element.text == "Cancel"
        control("Cancel").send_keys(Keys.ENTER)
        assert set_fixture_claim(False) is True

        control("Delete all…").send_keys(Keys.ENTER)
        wait.until(lambda d: "Delete all 3" in text())
        assert driver.switch_to.active_element.text == "Cancel"
        control("Yes, delete all").send_keys(Keys.ENTER)
        wait.until(lambda d: "Deleted 3 History entries from this browser." in text())
        cleared = snapshot()
        assert not cleared["events"] and not cleared["queue"] and not cleared["receipts"]
        sessions = {row["key"]:row for row in cleared["sessions"]}
        assert sessions["clear-session"]["scrobbled"] and not sessions["unrelated-session"]["scrobbled"]
        assert driver.execute_async_script("""
          const done=arguments[arguments.length-1];
          browser.storage.local.get('fixture-journal-sentinel').then(value=>done(value['fixture-journal-sentinel']));
        """) is True
        driver.refresh()
        wait.until(lambda d: "No scrobbles yet" in text())
        assert snapshot() == cleared
        write_installed_policy_receipt(
            "exact-firefox-zip-synthetic-history-clear", staleRowsPreserved=True,
            lateInFlightClaimPreserved=True, activeClaimDisabledClear=True,
            reviewedEntireFilteredLedger=True, deletedHistoryRows=3,
            closedLinkedCheckpoint=True, unrelatedStatePreserved=True,
        )
        print(f"PASS installed Firefox {driver.capabilities['browserVersion']} history-clear-confirmation: "
              "two-tab stale scope and late claim both preserved, active claim disabled deletion; "
              "fresh keyboard authorization under a filter removed all three local entries, queued job "
              "and receipt, closed the linked checkpoint, and preserved unrelated state")
        raise SystemExit(0)

    if os.environ.get("E2_JOURNEY") in ("manual-history", "manual-history-undo"):
        exercise_undo = os.environ.get("E2_JOURNEY") == "manual-history-undo"
        navigate("/options.html#history")
        wait.until(lambda d: state("ready"))
        title = "Fixture manual <local> item"
        updated = "Fixture revised <local> item"
        renamed = "Fixture final <local> item"
        def local_state():
            return driver.execute_async_script("""
              const done=arguments[arguments.length-1];
              const open=indexedDB.open('omniscrobbler-ledger');
              open.onerror=()=>done({error:'history database unavailable'});
              open.onsuccess=()=>{
                const db=open.result, tx=db.transaction(['events','queue','receipts','sessions']);
                const events=tx.objectStore('events').getAll(), jobs=tx.objectStore('queue').count(),
                  receipts=tx.objectStore('receipts').count(), sessions=tx.objectStore('sessions').count();
                tx.onabort=()=>{db.close();done({error:'history inspection aborted'});};
                tx.oncomplete=()=>{db.close();done({
                  rows:events.result.map(row=>({
                    id:row.id,title:row.state.rawTitle,kind:row.state.kind,url:row.state.url,
                    date:row.manualDate,chapter:row.state.chapter,episode:row.state.episode,
                    status:row.status,hasTargets:!!row.destinationIds?.length,
                  })),jobs:jobs.result,receipts:receipts.result,sessions:sessions.result,
                });};
              };
            """)
        def permissions():
            return driver.execute_async_script("""
              const done=arguments[arguments.length-1];
              browser.permissions.getAll().then(x=>done(x.origins.sort()));
            """)
        initial_permissions = permissions()
        def label(name):
            return wait.until(lambda d: d.find_element(By.CSS_SELECTOR, f'[aria-label="{name}"]'))
        def save():
            wait.until(lambda d: d.find_element(
                By.XPATH, "//button[normalize-space()='Save manual entry']")).send_keys(Keys.ENTER)
            wait.until(lambda d: d.execute_script("""
              return [...document.querySelectorAll('[role="status"]')].some(e=>
                ['Manual entry saved locally.', 'Manual entry updated locally.'].includes(e.textContent.trim()));
            """))
        wait.until(lambda d: d.find_element(
            By.XPATH, "//button[normalize-space()='Add manual entry']")).send_keys(Keys.ENTER)
        wait.until(lambda d: d.switch_to.active_element.get_attribute("aria-label") == "Manual title")
        label("Manual title").send_keys(title)
        Select(label("Manual media type")).select_by_value("manga")
        driver.execute_script("""
          const field=arguments[0];
          field.value='2024-02-29';
          field.dispatchEvent(new Event('input', {bubbles:true}));
          field.dispatchEvent(new Event('change', {bubbles:true}));
        """, label("Manual completion date"))
        label("Manual chapter").send_keys("6.5")
        save()
        first = local_state()
        assert first["jobs"] == first["receipts"] == first["sessions"] == 0, first
        assert len(first["rows"]) == 1, first
        row = first["rows"][0]
        assert row["title"] == title and row["url"] == "" and row["chapter"] == 6.5, row
        assert row["kind"] == "manga" and row["date"] == "2024-02-29", row
        assert row["status"] == "pending" and not row["hasTargets"], row
        assert driver.find_element(By.CSS_SELECTOR, "time[datetime='2024-02-29']").text == "2024-02-29"
        assert not driver.find_elements(By.CSS_SELECTOR, "li .main local")
        driver.refresh()
        Select(label("Status")).select_by_value("manual")
        add_button = lambda: wait.until(lambda d: d.find_element(
            By.XPATH, "//button[normalize-space()='Add manual entry']"))
        edit_label = "Edit manual entry for " + title
        label(edit_label).send_keys(Keys.ENTER)
        wait.until(lambda d: d.switch_to.active_element.get_attribute("aria-label") == "Manual title")
        cancel = wait.until(lambda d: d.find_element(
            By.XPATH, "//form[@aria-label='Edit manual History entry']//button[normalize-space()='Cancel']"))
        cancel.send_keys(Keys.ENTER)
        wait.until(lambda d: not d.find_elements(By.CSS_SELECTOR, "form[aria-label='Edit manual History entry']"))
        assert driver.switch_to.active_element.get_attribute("aria-label") == edit_label, (
            "Cancel sent focus away from the row that opened the editor: "
            + driver.switch_to.active_element.text
        )
        assert local_state() == first
        label(edit_label).send_keys(Keys.ENTER)
        assert label(edit_label).get_attribute("aria-expanded") == "true"
        assert add_button().get_attribute("aria-expanded") == "false"
        field = label("Manual title")
        field.clear()
        field.send_keys(updated)
        Select(label("Manual media type")).select_by_value("show")
        label("Manual season").send_keys("0")
        label("Manual episode").send_keys("7")
        save()
        wait.until(lambda d: d.switch_to.active_element.get_attribute("aria-label")
                   == "Edit manual entry for " + updated)
        assert label("Edit manual entry for " + updated).get_attribute("aria-expanded") == "false"

        # If the new title leaves the current results, return directly to their search control.
        if not exercise_undo:
            search = label("Filter history by title")
            search.send_keys("Fixture revised")
            label("Edit manual entry for " + updated).send_keys(Keys.ENTER)
            field = label("Manual title")
            field.clear()
            field.send_keys(renamed)
            save()
            expected_empty = "Nothing matches that filter."
            wait.until(lambda d: expected_empty in d.find_element(By.TAG_NAME, "body").text)
            wait.until(lambda d: d.switch_to.active_element.get_attribute("aria-label") == "Filter history by title")
            clear = wait.until(lambda d: d.find_element(
                By.XPATH, "//button[normalize-space()='Clear filters']"))
            clear.send_keys(Keys.ENTER)
            wait.until(lambda d: d.switch_to.active_element.get_attribute("aria-label") == "Filter history by title")
            label("Edit manual entry for " + renamed)
            updated = renamed

            # Use Firefox page zoom, not a resized fixture or rewritten CSS, to reach 320 and 360 CSS pixels.
            widths = []
            for outer_width in (640, 720):
                driver.set_window_size(outer_width, 900)
                driver.set_context("chrome")
                try:
                    driver.execute_script("ZoomManager.setZoomForBrowser(gBrowser.selectedBrowser, 2);")
                finally:
                    driver.set_context("content")
                target_width = outer_width // 2
                width = wait.until(lambda d: d.execute_script(
                    "return Math.abs(window.innerWidth-arguments[0])<3&&window.innerWidth", target_width
                ))
                geometry = driver.execute_script("""
                  const fields=['Filter history by title','Filter history from date','Filter history to date',
                    'Media type','Status','Filter history by source'].map(label=>document.querySelector('[aria-label="'+label+'"]'));
                  const client=document.documentElement.clientWidth, title=document.querySelector('li .main .title');
                  return {content:document.documentElement.scrollWidth,client,
                    titleWidth:title.clientWidth,titleContentWidth:title.scrollWidth,
                    titleLeft:title.getBoundingClientRect().left,titleRight:title.getBoundingClientRect().right,
                    fields:fields.map(field=>{
                      const rect=field.getBoundingClientRect();
                      return {width:Math.round(rect.width),inside:rect.left>=0&&rect.right<=client+1};
                    })};
                """)
                assert geometry["content"] <= geometry["client"] + 1, geometry
                assert (geometry["titleWidth"] >= 145 and geometry["titleLeft"] >= 0
                        and geometry["titleRight"] <= geometry["client"] + 1
                        and geometry["titleContentWidth"] <= geometry["titleWidth"] + 1), (
                    "The History row controls squeezed or clipped the visible title: " + str(geometry)
                )
                assert len(geometry["fields"]) == 6 and all(field["inside"] and field["width"] >= 90
                    for field in geometry["fields"]), geometry
                widths.append(width)
                if os.environ.get("E2_FIREFOX_HISTORY_VISUAL_DIR"):
                    directory = Path(os.environ["E2_FIREFOX_HISTORY_VISUAL_DIR"])
                    driver.save_full_page_screenshot(str(directory / f"history-{target_width}.png"))

        driver.refresh()
        wait.until(lambda d: updated in d.find_element(By.TAG_NAME, "body").text)
        final = local_state()
        assert len(final["rows"]) == 1 and final["rows"][0]["id"] == row["id"], final
        assert final["rows"][0]["title"] == updated and final["rows"][0]["episode"] == 7, final
        assert final["rows"][0]["date"] == "2024-02-29" and final["rows"][0].get("chapter") is None, final
        assert final["jobs"] == final["receipts"] == final["sessions"] == 0 and permissions() == initial_permissions
        if exercise_undo:
            remove = lambda: label("Delete " + updated)
            undo_button = "//button[normalize-space()='Undo manual deletion']"
            remove().send_keys(Keys.ENTER)
            undo_control = wait.until(lambda d: d.find_element(By.XPATH, undo_button))
            assert not local_state()["rows"]
            wait.until(lambda d: d.switch_to.active_element.text == "Undo manual deletion")
            undo_control.send_keys(Keys.ENTER)
            wait.until(lambda d: updated in d.find_element(By.TAG_NAME, "body").text)
            assert local_state() == final
            remove().send_keys(Keys.ENTER)
            wait.until(lambda d: d.find_element(
                By.XPATH, "//button[normalize-space()='Dismiss undo']")).send_keys(Keys.ENTER)
            assert not driver.find_elements(By.XPATH, undo_button)
            driver.refresh()
            assert not driver.find_elements(By.XPATH, undo_button) and not local_state()["rows"]
            print(f"PASS installed Firefox {driver.capabilities['browserVersion']} manual-history-undo: "
                  "keyboard deletion and byte-equivalent local restore, focus moved to Undo, "
                  "dismiss and reload did not resurrect, zero delivery writes")
            raise SystemExit(0)
        if archive:
            verify_served_package(driver, package_stamp["files"])
            assert verify_archive(archive, package_stamp, package_proof["sha"]) == package_proof
            print(json.dumps({**package_proof, "browserVersion": driver.capabilities["browserVersion"],
                "keyboardCancelReturnsToItem": True, "keyboardSaveReturnsToItem": True,
                "filteredItemReturnsToSearch": True, "cssWidths": widths, "allVisibleTitlesReflowed": True, "noHorizontalOverflow": True,
                "rowsAfterReload": len(final["rows"]), "queueRows": final["jobs"],
                "deliveryReceipts": final["receipts"], "hostGrants": len(initial_permissions)}))
        print(f"PASS installed Firefox {driver.capabilities['browserVersion']} manual-history: "
              "keyboard add/edit, row focus on Cancel and Save, search focus for a filtered-out item, "
              "320 and 360 CSS px, leap-day and fractional chapter, same occurrence after reload, "
              "zero URL/session/job/receipt/permission changes")
        raise SystemExit(0)

    if queued_history_edit:
        navigate("/options.html#history")
        wait.until(lambda d: state("ready"))
        before = state("queued-edit-seed")
        driver.refresh()
        ordinary = "Fixture ordinary queued episode"
        mapped = "Fixture mapped queued episode"
        try:
            mapped_row = wait.until(lambda d: d.find_element(
                By.XPATH, f"//li[.//span[contains(concat(' ',normalize-space(@class),' '),' title ') and normalize-space()='{mapped}']]"))
            assert "Destination episode numbers are fixed while queued." in mapped_row.text
            assert not mapped_row.find_elements(By.CSS_SELECTOR, ".edit-btn")
            edit = f"//button[@aria-label='Edit position for {ordinary}']"
            def save_key():
                wait.until(EC.element_to_be_clickable((By.CSS_SELECTOR, ".save-btn"))).send_keys(Keys.ENTER)
                wait.until(lambda d: d.find_element(By.XPATH, edit))
            wait.until(lambda d: d.find_element(By.XPATH, edit)).send_keys(Keys.ENTER)
            save_key()
            assert state("queued-edit-read") == before
            driver.find_element(By.XPATH, edit).send_keys(Keys.ENTER)
            episode = wait.until(lambda d: d.find_element(By.CSS_SELECTOR, "input[aria-label='Edit episode']"))
            episode.clear()
            episode.send_keys("4")
            save_key()
            after = state("queued-edit-read")
            assert after["rows"][0]["state"]["episode"] == 4
            assert after["rows"][0]["corrected"] is True
            assert after["rows"][1] == before["rows"][1]
            assert after["jobs"] == 2 and after["receipts"] == 0
            assert all(job["accountId"] == "synthetic-reviewed-account" for job in after["jobRows"])
            mapped_job = lambda jobs: next(job for job in jobs if job["eventId"] == "queued-edit-mapped")
            assert mapped_job(after["jobRows"]) == mapped_job(before["jobRows"])
            if archive:
                verify_served_package(driver, package_stamp["files"])
                assert verify_archive(archive, package_stamp, package_proof["sha"]) == package_proof
            print(f"PASS installed Firefox {driver.capabilities['browserVersion']} queued-history-edit: "
                  "fixed mapped episode, no-op kept exact timer, ordinary edit updated one number without "
                  "rebinding either synthetic account; zero receipts")
        finally:
            state("queued-edit-clear")
        raise SystemExit(0)

    if os.environ.get("E2_JOURNEY") == "episode-delivery-preview":
        pattern = "https://example.invalid/*"
        navigate("/options.html#history")
        wait.until(lambda d: state("ready"))
        original = state("delivery-seed")["rows"][0]
        driver.refresh()  # The synthetic IDB insertion deliberately bypasses app revision publication.
        wait.until(lambda d: "Fixture fractional episode" in d.find_element(By.TAG_NAME, "body").text)
        history = driver.current_window_handle
        button = "//button[@aria-label='Review episode delivery for Fixture fractional episode']"
        region = "[aria-label='Episode delivery preview']"
        try:
            wait.until(lambda d: d.find_element(By.XPATH, button)).send_keys(Keys.ENTER)
            preview = wait.until(lambda d: d.find_element(By.CSS_SELECTOR, region))
            wait.until(lambda _: "never rounded" in preview.text and "Nothing will queue" in preview.text)
            decide_native_host_prompt(pattern, allow=True)
            driver.set_context("chrome")
            try:
                result = driver.execute_async_script("""
                    const done=arguments[arguments.length-1];
                    (async()=>{
                      const {ExtensionPermissions}=ChromeUtils.importESModule('resource://gre/modules/ExtensionPermissions.sys.mjs');
                      const {ExtensionParent}=ChromeUtils.importESModule('resource://gre/modules/ExtensionParent.sys.mjs');
                      const ext=ExtensionParent.GlobalManager.getExtension(arguments[0]);
                      await ExtensionPermissions.add(arguments[0], {permissions:[],origins:[],
                        data_collection:['authenticationInfo','websiteActivity','websiteContent']}, ext);
                    })().then(()=>done({ok:true}),error=>done({error:String(error)}));
                """, ADDON)
                assert result.get("ok"), result
            finally:
                driver.set_context("content")
            driver.switch_to.window(history)
            assert driver.execute_async_script("""
              const done=arguments[arguments.length-1];
              browser.permissions.contains({data_collection:['authenticationInfo','websiteActivity','websiteContent']}).then(done);
            """)
            def rules(simkl_provider):
                return driver.execute_async_script("""
                  const done=arguments[arguments.length-1], id=arguments[0];
                  const source={hostname:'example.invalid',title:'Fixture fractional episode',kind:'anime',
                    sourceSeason:0,first:6.5,last:6.5,createdAt:Date.now()};
                  browser.storage.local.set({
                    'unit-mapping-rules':[
                      {...source,destination:'anilist',providerId:'123',targetFirst:7},
                      {...source,destination:'simkl',providerId:id,targetFirst:12}],
                    'backends:anilist':{accessToken:'synthetic-not-an-account',accountId:'test-anilist',expiresAt:Date.now()+3600000},
                    'backends:simkl':{accessToken:'synthetic-not-an-account',accountId:'test-simkl',expiresAt:Date.now()+3600000}
                  }).then(()=>done(true),()=>done(false));
                """, simkl_provider)
            assert rules("999")
            wait.until(lambda _: "episode 7 (mapped)" in preview.text and
                       "Mapping provider identity does not match" in preview.text and
                       "rule points to series ID 999" in preview.text and "Nothing will queue" in preview.text)
            assert rules("456")
            wait.until(lambda _: "episode 12 (mapped)" in preview.text and
                       "Ready for your explicit confirmation" in preview.text)
            ready_state = state("delivery-read")
            assert ready_state["rows"] == [original]
            assert ready_state["jobs"] == ready_state["receipts"] == 0
            assert driver.execute_async_script("""
              const done=arguments[arguments.length-1];
              browser.permissions.remove({data_collection:['websiteContent']}).then(done);
            """)
            wait.until(lambda _: "Destination data permission is not granted" in preview.text)
            assert driver.execute_async_script("""
              const done=arguments[arguments.length-1];
              browser.permissions.remove({origins:[arguments[0]]}).then(done);
            """, pattern)
            wait.until(lambda _: "Tracking permission for the source is not active" in preview.text)
            final = state("delivery-read")
            assert final["rows"] == [original], final
            assert final["jobs"] == final["receipts"] == 0, final
            assert not driver.execute_async_script("""
              const done=arguments[arguments.length-1];
              browser.storage.local.get(null).then(v=>done(Object.keys(v).some(k=>k.startsWith('alias:'))));
            """)
            navigate("/popup.html")
            wait.until(lambda d: d.find_element(By.CSS_SELECTOR, ".candidate")).send_keys(Keys.ENTER)
            wait.until(lambda d: "Tracking permission for the source is not active" in
                       d.find_element(By.CSS_SELECTOR, region).text)
            queue = driver.find_element(By.XPATH, "//button[normalize-space()='Queue this occurrence']")
            assert not queue.is_enabled()
            print(f"PASS installed Firefox {driver.capabilities['browserVersion']} episode-delivery-preview: "
                  "synthetic occurrence, native host Allow/revoke and tracker data revoke, fractional and identity mismatch, "
                  "two exact mappings, stale preview refreshed, revoked confirmation disabled, "
                  "inputs untouched, zero aliases, jobs or receipts")
        except TimeoutException as error:
            panels = [element.text for element in driver.find_elements(By.CSS_SELECTOR, region)]
            raise AssertionError(("episode preview timed out", driver.current_url.endswith("#history"), panels)) from error
        finally:
            driver.switch_to.window(history)
            state("delivery-clear")
        raise SystemExit(0)

    if os.environ.get("E2_JOURNEY") == "fractional-episode":
        navigate("/options.html#history")
        wait.until(lambda d: state("ready"))
        original = state("fractional-seed")["rows"][0]
        try:
            navigate("/popup.html")
            wait.until(lambda d: "This destination needs a whole episode number." in
                       d.find_element(By.TAG_NAME, "body").text)
            popup = driver.current_window_handle
            before = set(driver.window_handles)
            wait.until(lambda d: d.find_element(
                By.XPATH, "//button[normalize-space()='Open episode rules']")).send_keys(Keys.ENTER)
            settings = wait.until(lambda d: next(iter(set(d.window_handles) - before), False))
            driver.switch_to.window(settings)
            wait.until(lambda d: d.find_element(
                By.XPATH, "//details[@open]/summary[normalize-space()='Episode numbering rules']"))

            def field(label, tag):
                xpath = "//details[@open]//label[starts-with(normalize-space(.),'" + label + "')]//" + tag
                return wait.until(lambda d: d.find_element(By.XPATH, xpath))

            Select(field("Mapping scope", "select")).select_by_value("anilist")
            for label, value in [
                ("Source hostname", "example.invalid"),
                ("Exact provider series/anime ID", "123"),
                ("Exact raw title", "Fixture fractional episode"),
                ("Source season", "0"),
                ("First source episode", "6.5"),
                ("Last source episode", "6.5"),
                ("First destination episode", "7"),
            ]:
                element = field(label, "input")
                element.clear()
                element.send_keys(value)
            wait.until(lambda d: "6.5 → 7" in " ".join(d.find_element(By.TAG_NAME, "body").text.split()))
            driver.find_element(By.XPATH, "//button[normalize-space()='Save episode rule']").send_keys(Keys.ENTER)
            wait.until(lambda d: "Rule saved" in d.find_element(By.TAG_NAME, "body").text)
            driver.refresh()
            wait.until(lambda d: "Fixture fractional episode" in d.find_element(By.TAG_NAME, "body").text)
            rules = driver.execute_async_script("""
                const done=arguments[arguments.length-1];
                browser.storage.local.get('unit-mapping-rules').then(v=>done(v['unit-mapping-rules']));
            """)
            assert len(rules) == 1
            assert rules[0]["first"] == rules[0]["last"] == 6.5
            assert rules[0]["sourceSeason"] == 0
            assert rules[0]["targetFirst"] == 7
            assert rules[0]["providerId"] == "123"
            driver.close()
            driver.switch_to.window(popup)
            driver.refresh()
            wait.until(lambda d: "This destination needs a whole episode number." in
                       d.find_element(By.TAG_NAME, "body").text)
            final = state("fractional-read")
            assert final["rows"][0] == original
            assert final["jobs"] == final["receipts"] == 0
            print(f"PASS installed Firefox {driver.capabilities['browserVersion']} fractional episode review: "
                  "6.5 and season zero retained; exact rule survives reload, no jobs or receipts")
        finally:
            state("fractional-clear")
        raise SystemExit(0)

    if os.environ.get("E2_JOURNEY") == "episode-conflict":
        navigate("/options.html#history")
        wait.until(lambda d: state("ready"))
        original = state("unit-seed")["rows"][0]
        try:
            navigate("/popup.html")
            wait.until(lambda d: "Episode numbering needs review. Nothing was queued." in
                       d.find_element(By.TAG_NAME, "body").text)
            popup = driver.current_window_handle
            before = set(driver.window_handles)
            wait.until(lambda d: d.find_element(
                By.XPATH, "//button[normalize-space()='Open episode rules']")).send_keys(Keys.ENTER)
            settings = wait.until(lambda d: next(iter(set(d.window_handles) - before), False))
            driver.switch_to.window(settings)
            wait.until(lambda d: d.current_url.endswith("/options.html?open=episode-numbering#preferences"))
            wait.until(lambda d: d.find_element(
                By.XPATH, "//details[@open]/summary[normalize-space()='Episode numbering rules']"))
            driver.close()
            driver.switch_to.window(popup)
            wait.until(lambda d: d.find_element(
                By.XPATH, "//button[normalize-space()='Correct episode or chapter…']")).send_keys(Keys.ENTER)
            for label, value in [("Provider season", "0"), ("Provider episode", "1")]:
                field = wait.until(lambda d: d.find_element(
                    By.XPATH, "//label[normalize-space()='" + label + "']//input"))
                field.clear()
                field.send_keys(value)
            driver.find_element(
                By.XPATH, "//button[normalize-space()='Save unit for this capture']").send_keys(Keys.ENTER)
            wait.until(lambda d: state("unit-read")["rows"][0]["state"]["episode"] == 1)
            driver.refresh()
            wait.until(lambda d: "Episode numbering needs review" in d.find_element(By.TAG_NAME, "body").text)
            corrected = state("unit-read")
            row = corrected["rows"][0]
            assert row["capturedUnit"]["episode"] == original["state"]["episode"] == 42
            assert row["capturedUnit"]["season"] == original["state"]["season"] == 1
            assert row["state"]["season"] == 0
            assert row["status"] == "needs-confirmation"
            assert corrected["jobs"] == corrected["receipts"] == 0
            print(f"PASS installed Firefox {driver.capabilities['browserVersion']} episode-conflict recovery: "
                  "Preferences opens, manual special numbering persists, raw episode preserved, no jobs or receipts")
        finally:
            state("unit-clear")
        raise SystemExit(0)

    journey = os.environ.get("E2_JOURNEY")
    if journey not in (None, "manga-release-review"):
        raise ValueError(f"Unknown Firefox review journey: {journey}")
    navigate("/options.html#history")
    wait.until(lambda d: state("ready"))
    original = state("seed")["rows"][0]
    try:
        navigate("/popup.html")
        keep, review = "review-release-local", "review-release-separate"
        local_button, review_button = "Keep this occurrence local", "Review title match"
        wait.until(lambda d: card(keep, local_button))[0].send_keys(Keys.ENTER)
        wait.until(lambda d: not card(keep, local_button))
        assert not card(review, "Not media; never ask again")
        assert not card(review, "Search")
        card(review, review_button)[0].send_keys(Keys.ENTER)
        wait.until(lambda d: card(review, "Search"))
        driver.refresh()
        wait.until(lambda d: card(review, "Search"))
        assert not card(review, "Not media; never ask again")
        wait.until(lambda d: card(review, "Keep this occurrence local instead"))
        final = state("read")
        assert final["rows"][0] == original
        assert final["rows"][1]["releaseReview"] == "kept-local"
        assert final["rows"][2]["releaseReview"] == "review-match"
        assert final["rows"][2]["status"] == "needs-confirmation"
        assert final["jobs"] == final["receipts"] == 0
        print(f"PASS installed Firefox {driver.capabilities['browserVersion']} release review: "
              "both choices survive reload, original unchanged, zero jobs and receipts")
    finally:
        state("clear")
