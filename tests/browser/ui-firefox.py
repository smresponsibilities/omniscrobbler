"""Production Firefox UI acceptance: real temporary add-on, no provider network."""
import hashlib
import json
import os
from pathlib import Path

from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service
from selenium.webdriver.support.ui import Select, WebDriverWait

ADDON = "omniscrobbler@shivammahajan.com"
BASE = ""
TABS = [
    ("sites", "Sites", "Tracked sites"),
    ("history", "History", "History"),
    ("library", "Library", "Library"),
    ("learning", "Learning", "Learning · local pilot"),
    ("journal", "Journal", "Private journal · manual pilot"),
    ("stats", "Stats", "Activity"),
    ("accounts", "Accounts", "Accounts"),
    ("preferences", "Preferences", "Appearance and page notifications"),
]
out = Path(os.environ["E2_EVIDENCE_DIR"])
out.mkdir(parents=True, exist_ok=True)
stamp = json.loads(Path(os.environ["E2_BUILD_STAMP"]).read_text())
axe = Path(os.environ["E2_AXE"]).read_text()
options = Options()
options.add_argument("-headless")
options.set_preference("network.proxy.type", 1)
options.set_preference("network.proxy.http", "127.0.0.1")
options.set_preference("network.proxy.http_port", 1)
options.set_preference("network.proxy.ssl", "127.0.0.1")
options.set_preference("network.proxy.ssl_port", 1)
options.set_preference("network.proxy.no_proxies_on", "")
driver = webdriver.Firefox(options=options, service=Service(service_args=["--allow-system-access"], log_output=str(out / "geckodriver.log")))
driver.set_script_timeout(30)
wait = WebDriverWait(driver, 15)
results = []


def heading(text):
    # WebDriver rendered text applies CSS text-transform. Match the semantic DOM
    # heading and independently require it to be visible.
    return wait.until(lambda d: next((e for e in d.find_elements(By.CSS_SELECTOR, "h1,h2,h3")
                                     if e.is_displayed() and e.get_property("textContent").strip() == text), False))


def open_extension_page(path):
    # Firefox 153+ restricts direct content-context privileged navigation.
    # Use browser UI only to open our own test extension, then return to content.
    target = BASE + path
    previous = driver.current_window_handle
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
    opened = wait.until(lambda d: next(iter(set(d.window_handles) - before), False))
    driver.switch_to.window(opened)
    wait.until(lambda d: d.current_url == target and d.execute_script(
        "return document.readyState === 'complete'"))
    driver.switch_to.window(previous)
    driver.close()
    driver.switch_to.window(opened)
    assert set(driver.window_handles) == (before - {previous}) | {opened}


def go(tab, label, title):
    open_extension_page("/options.html#" + tab)
    heading(title)
    active = driver.find_elements(By.CSS_SELECTOR, 'nav[aria-label="Settings sections"] [aria-current="page"]')
    assert len(active) == 1 and active[0].is_displayed() and active[0].get_property("textContent").strip() == label


def screen(name):
    geometry = driver.execute_script(
        "return {viewport:document.documentElement.clientWidth,content:document.documentElement.scrollWidth};"
    )
    driver.save_full_page_screenshot(str(out / (name + ".png")))
    driver.execute_script(axe)
    audit = driver.execute_async_script("""
        const done=arguments[arguments.length-1];
        axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa']}})
        .then(r=>done({violations:r.violations.map(v=>({id:v.id,impact:v.impact,
          nodes:v.nodes.map(n=>({target:n.target,failureSummary:n.failureSummary}))})),
          incomplete:r.incomplete.map(v=>({id:v.id,count:v.nodes.length}))}))
        .catch(e=>done({error:String(e)}));
    """)
    (out / (name + "-axe.json")).write_text(json.dumps(audit, indent=2))
    assert "error" not in audit, audit
    assert not audit["violations"], audit["violations"]
    assert geometry["content"] <= geometry["viewport"] + 1, geometry
    return geometry


def check(name, action):
    try:
        results.append({"name": name, "status": "PASS", "details": action()})
    except Exception as error:
        results.append({"name": name, "status": "FAIL", "error": str(error)})
        try:
            driver.save_screenshot(str(out / (name + "-failure.png")))
        except Exception:
            pass
    print(results[-1], flush=True)


def set_theme(theme):
    go(*TABS[-1])
    select = wait.until(lambda d: next((e for e in d.find_elements(By.CSS_SELECTOR, "select")
                                        if e.is_enabled() and any(o.get_attribute("value") == theme
                                            for o in Select(e).options)), False))
    Select(select).select_by_value(theme)
    driver.find_element(By.XPATH, "//button[normalize-space()='Save preferences']").click()
    wait.until(lambda d: "Saved. Appearance" in d.find_element(By.TAG_NAME, "body").text)


def visit(tab, label, title, name):
    go(tab, label, title)
    return screen(name)


try:
    assert driver.install_addon(str(Path(".output/firefox-mv3").resolve()), temporary=True) == ADDON
    driver.set_context("chrome")
    try:
        BASE = wait.until(lambda d: d.execute_script("""
            const policy = WebExtensionPolicy.getByID(arguments[0]);
            return policy ? policy.getURL('') : null;
        """, ADDON)).rstrip("/")
    finally:
        driver.set_context("content")
    assert BASE.startswith("moz-extension://"), BASE
    (out / "startup.json").write_text(json.dumps({
        "addon": ADDON, "base": BASE, "firefox": driver.capabilities.get("browserVersion"),
        "geckodriver": driver.capabilities.get("moz:geckodriverVersion"),
    }, indent=2))
    go(*TABS[1])
    assert driver.execute_script("return browser.runtime.id") == ADDON
    proof = driver.execute_async_script("""
        const paths=arguments[0], done=arguments[arguments.length-1];
        (async()=>{
          const files=[];
          for(const name of paths){
            const res=await fetch(browser.runtime.getURL(name),{cache:'no-store'});
            if(!res.ok)throw Error(name);
            const digest=await crypto.subtle.digest('SHA-256',await res.arrayBuffer());
            files.push([name,Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('')]);
          }
          return {files,version:browser.runtime.getManifest().version};
        })().then(done,e=>done({error:String(e)}));
    """, [name for name, _ in stamp["files"]])
    assert proof.get("files") == stamp["files"] and proof.get("version") == stamp["version"], proof
    digest = hashlib.sha256(json.dumps(proof["files"], separators=(",", ":"), ensure_ascii=False).encode()).hexdigest()
    assert digest == stamp["digest"]
    (out / "runtime.json").write_text(json.dumps({"scope": "runtime-served-byte-match",
        "sha": stamp["sha"], "digest": digest, "files": len(proof["files"])}, indent=2))
    for theme in ("light", "dark"):
        set_theme(theme)
        for width in (1280, 600):
            driver.set_window_size(width, 900)
            for tab, label, title in TABS:
                name = f"{theme}-{width}-{tab}"
                check(name, lambda: visit(tab, label, title, name))
        def popup():
            open_extension_page("/popup.html")
            heading("Start tracking")
            return screen(theme + "-popup")
        check(theme + "-popup", popup)
except Exception as error:
    results.append({"name": "startup-or-harness", "status": "FAIL", "error": str(error)})
    try:
        driver.set_context("content")
        diagnostic = driver.execute_script("""
            return {url: location.href, title: document.title, ready: document.readyState,
              headings: Array.from(document.querySelectorAll('h1,h2,h3'), e => e.textContent)};
        """)
        (out / "startup-failure.json").write_text(json.dumps(diagnostic, indent=2))
        driver.save_screenshot(str(out / "startup-failure.png"))
    except Exception as diagnostic_error:
        print("Startup diagnostic failure:", diagnostic_error, flush=True)
    raise
finally:
    (out / "ui-results.json").write_text(json.dumps(results, indent=2))
    driver.quit()
assert len(results) == 34 and all(row["status"] == "PASS" for row in results), "Firefox UI failures; inspect evidence"
