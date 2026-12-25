"""Verify occurrence-only release review in the real installed Firefox popup document."""
import json
import os
import shutil
from pathlib import Path

from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service
from selenium.webdriver.support.ui import Select, WebDriverWait

ADDON = "omniscrobbler@shivammahajan.com"
SOURCE = Path(__file__).with_name("manga-release-state.cjs").read_text().strip()
assert SOURCE.startswith("module.exports = ")
SOURCE = SOURCE.removeprefix("module.exports = ").removesuffix(";")
driver_binary = os.environ.get("GECKODRIVER") or shutil.which("geckodriver")
if not driver_binary:
    raise RuntimeError("Supply an installed geckodriver; Selenium Manager is intentionally not used.")
options = Options()
options.add_argument("-headless")
if os.environ.get("FIREFOX_BINARY"):
    options.binary_location = os.environ["FIREFOX_BINARY"]
options.set_preference("network.proxy.type", 1)
for scheme in ("http", "ssl"):
    options.set_preference("network.proxy." + scheme, "127.0.0.1")
    options.set_preference("network.proxy." + scheme + "_port", 1)
options.set_preference("network.proxy.no_proxies_on", "")

with webdriver.Firefox(
    options=options,
    service=Service(executable_path=driver_binary, service_args=["--allow-system-access"]),
) as driver:
    wait = WebDriverWait(driver, 20)
    assert driver.install_addon(str(Path(".output/firefox-mv3").resolve()), temporary=True) == ADDON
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
