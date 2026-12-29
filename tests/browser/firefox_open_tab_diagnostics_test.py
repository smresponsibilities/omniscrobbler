"""Prove the Firefox failure witness does not echo raw paths, URLs or tokens."""
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase, main
from firefox_open_tab_diagnostics import sanitized_driver_tail


class DriverTailTest(TestCase):
    def test_output_is_only_fixed_categories(self):
        with TemporaryDirectory() as directory:
            log = Path(directory, "gecko.log")
            log.write_text("secret header https://host\n"
                           "SyntaxError at moz-extension://location:1\n"
                           "/path script Missing host permission for URL private/token=1\n"
                           "arbitrary line token=91\n")
            self.assertEqual(sanitized_driver_tail(log), [
                "script-syntax-error", "host-permission-error",
            ])

    def test_tail_is_bounded_and_missing_file_returns_empty(self):
        with TemporaryDirectory() as directory:
            log = Path(directory, "gecko.log")
            self.assertEqual(sanitized_driver_tail(log), [])
            log.write_text("SyntaxError token=secret\n" * 3000)
            self.assertEqual(sanitized_driver_tail(log), ["script-syntax-error"] * 12)


if __name__ == "__main__":
    main()
