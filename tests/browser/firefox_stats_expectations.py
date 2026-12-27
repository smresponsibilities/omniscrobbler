"""Firefox Stats assertions shared with the installed large-history journey."""
from selenium.common.exceptions import StaleElementReferenceException, TimeoutException
from selenium.webdriver.common.by import By
from selenium.webdriver.support.ui import WebDriverWait


def wait_for_stats_counts(driver, total, top_title_count, timeout=180):
    """A pending read deliberately has no tiles. Never interpret it as zero or as a crash."""
    observed = ()

    def ready(page):
        nonlocal observed
        alerts = page.find_elements(By.CSS_SELECTOR, '[role="alert"]')
        if any('Unable to refresh statistics.' in alert.text for alert in alerts):
            raise AssertionError('Firefox Stats reported a failed History read')
        observed = tuple(control.text for control in page.find_elements(By.CSS_SELECTOR, '.tiles .value'))
        if len(observed) == 4 and observed[0] == str(total) and observed[2] == str(top_title_count):
            return observed
        return False

    try:
        return WebDriverWait(driver, timeout, ignored_exceptions=(StaleElementReferenceException,)).until(ready)
    except TimeoutException as error:
        raise AssertionError(f'Firefox Stats expected total={total}, top title count={top_title_count}; saw {observed!r}') from error
