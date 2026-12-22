"""Exercise the local server without an SDK, model, piano or user score."""

import io
import json
import sys
import threading
import unittest
import urllib.request
import zipfile
from pathlib import Path
from http.server import ThreadingHTTPServer
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "server"))
import host
import studio

SCORE = (ROOT / "web/rhythm.musicxml").read_bytes()


class ImportTests(unittest.TestCase):
    def test_meter_voices_and_tie(self):
        seq = studio.score(SCORE)["seq"]
        self.assertEqual([e["beats"] for e in seq], [1.5, 0.5, 1, 3, 2])
        self.assertEqual(seq[0]["notes"][1]["length"], 4)
        self.assertTrue(seq[3]["notes"][0]["tied"])
        self.assertEqual(seq[3]["notes"][0]["length"], 2)

    def test_compressed_musicxml(self):
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w") as z:
            z.writestr("META-INF/container.xml", "<container/>")
            z.writestr("music.musicxml", SCORE)
        self.assertEqual(studio.score(buf.getvalue()), studio.score(SCORE))

    def test_desktop(self):
        with ThreadingHTTPServer(("127.0.0.1", 0), host.App) as http:
            address = f"127.0.0.1:{http.server_port}"
            base = "http://" + address
            with patch.object(host, "localHost", address):
                threading.Thread(target=http.serve_forever, daemon=True).start()
                try:
                    with urllib.request.urlopen(base + "/", timeout=5) as page:
                        self.assertIn(b"main.js", page.read())
                    req = urllib.request.Request(
                        base + "/read",
                        data=SCORE,
                        headers={"Origin": base, "X-Ivory": "1"},
                    )
                    with urllib.request.urlopen(req, timeout=5) as result:
                        self.assertEqual(len(json.load(result)["seq"]), 5)
                finally:
                    http.shutdown()
