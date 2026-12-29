"""Consent fixture regressions: the retry is only for observed grant visibility."""
import unittest
from unittest.mock import Mock, call, patch

from firefox_lookup_policy import CATALOG_GRANTS, closed_proxy_accounts

ADDON = "fixture@example.invalid"


class FixtureReadbackTests(unittest.TestCase):
    def fixture(self, *results):
        driver = Mock()
        driver.execute_async_script.side_effect = results
        return driver

    def test_waits_for_both_scopes_without_requesting_again(self):
        driver = self.fixture("ok", "pending-hosts", "pending-data", "ok")
        with patch("builtins.print") as receipt:
            closed_proxy_accounts(driver, ADDON)
        receipt.assert_called_once_with("Closed-proxy fixture readback recovered: pending-data")
        self.assertEqual(driver.execute_async_script.call_count, 4)
        self.assertEqual([op.args[1:] for op in driver.execute_async_script.call_args_list],
                         [(ADDON, CATALOG_GRANTS)] * 4)
        self.assertEqual(driver.set_context.call_args_list, [call("chrome"), call("content")])

    def test_never_proceeds_without_combined_consent(self):
        driver = Mock()
        driver.execute_async_script.side_effect = ["ok", "pending-combined"]
        with patch("firefox_lookup_policy.WebDriverWait") as wait:
            def expired(readback):
                from selenium.common.exceptions import TimeoutException
                self.assertFalse(readback(driver))
                raise TimeoutException()
            wait.return_value.until.side_effect = expired
            with self.assertRaisesRegex(AssertionError, "granted scope was not visible: pending-combined"):
                closed_proxy_accounts(driver, ADDON)
        self.assertEqual(driver.execute_async_script.call_count, 2)

    def test_never_retries_explicit_fixture_failures(self):
        for stage in ("wrong-extension-context", "readback-rejected", "storage-rejected"):
            with self.subTest(stage=stage):
                driver = self.fixture("ok", stage)
                with self.assertRaisesRegex(AssertionError, stage):
                    closed_proxy_accounts(driver, ADDON)
                self.assertEqual(driver.execute_async_script.call_count, 2)

    def test_rejected_or_non_fixture_grant_stops_before_account_setup(self):
        for stage in ("grant-rejected", "not-a-temporary-install"):
            with self.subTest(stage=stage):
                driver = self.fixture(stage)
                with self.assertRaisesRegex(AssertionError, stage):
                    closed_proxy_accounts(driver, ADDON)
                driver.execute_async_script.assert_called_once()
                self.assertEqual(driver.set_context.call_args_list, [call("chrome"), call("content")])


if __name__ == "__main__":
    unittest.main()
