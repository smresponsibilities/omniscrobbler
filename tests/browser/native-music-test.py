import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location(
    "music_recorder", Path(__file__).resolve().parents[2] / "tools/native-media-music.py")
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class ObservationTests(unittest.TestCase):
    def test_valid_and_private_fields(self):
        row = dict(title="Été", artist="Artist", position=4, duration=12, playing=True,
                   persistentId="secret", path="/private")
        result = module.observation(row, 123)
        self.assertEqual(result["source"], "music-applescript")
        self.assertEqual(result["app"], "com.apple.Music")
        self.assertEqual(result["title"], "Été")
        self.assertNotIn("persistentId", result)
        self.assertNotIn("path", result)
        for key, value in (("position", 13), ("duration", float("nan")), ("title", " "),
                           ("playing", 1), ("position", True)):
            self.assertIsNone(module.observation({**row, key: value}, 123))
        self.assertIsNone(module.observation(None, 123))


if __name__ == "__main__":
    unittest.main()
