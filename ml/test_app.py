"""Tests for the ML service with a stand-in model (no download). Run: cd ml && python -m unittest"""
import io
import json
import threading
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer

import app


class FakeModel:
    name = "fake-e5"

    def __init__(self):
        self.calls = []

    def embed(self, text, kind):
        self.calls.append((text, kind))
        return [0.0] * 383 + [1.0]


class ServiceTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.model = FakeModel()
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), app.make_handler(cls.model))
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()
        cls.base = f"http://127.0.0.1:{cls.server.server_address[1]}"

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()

    def post(self, path, body, ctype="application/json"):
        req = urllib.request.Request(self.base + path, data=body, headers={"Content-Type": ctype}, method="POST")
        try:
            with urllib.request.urlopen(req, timeout=5) as r:
                return r.status, r.read(), r.headers.get("Content-Type")
        except urllib.error.HTTPError as e:
            return e.code, e.read(), e.headers.get("Content-Type")

    def test_health(self):
        with urllib.request.urlopen(self.base + "/health") as r:
            self.assertEqual(json.loads(r.read()), {"ok": True, "model": "fake-e5"})

    def test_embed_passage_and_query(self):
        s, b, _ = self.post("/embed/text", json.dumps({"text": "Diwali gifting", "kind": "query"}).encode())
        self.assertEqual(s, 200)
        out = json.loads(b)
        self.assertEqual(len(out["vector"]), 384)
        self.assertEqual(self.model.calls[-1], ("Diwali gifting", "query"))
        self.post("/embed/text", json.dumps({"text": "x", "kind": "anything"}).encode())
        self.assertEqual(self.model.calls[-1][1], "passage")

    def test_embed_rejects_bad_input(self):
        for body in [b"", b"not json", json.dumps({"text": "   "}).encode()]:
            s, _, _ = self.post("/embed/text", body)
            self.assertEqual(s, 400, body)

    def test_text_is_capped(self):
        self.post("/embed/text", json.dumps({"text": "a" * 20000}).encode())
        self.assertEqual(len(self.model.calls[-1][0]), app.MAX_TEXT)

    def test_resize_shrinks_to_max_edge_as_jpeg(self):
        from PIL import Image

        buf = io.BytesIO()
        Image.new("RGBA", (1080, 1350), (200, 30, 30, 255)).save(buf, "PNG")
        s, b, ctype = self.post("/resize?max=768", buf.getvalue(), "image/png")
        self.assertEqual(s, 200)
        self.assertEqual(ctype, "image/jpeg")
        img = Image.open(io.BytesIO(b))
        self.assertEqual(max(img.size), 768)
        self.assertEqual(img.size, (614, 768))

    def test_resize_never_enlarges(self):
        from PIL import Image

        buf = io.BytesIO()
        Image.new("RGB", (300, 200)).save(buf, "PNG")
        s, b, _ = self.post("/resize?max=768", buf.getvalue(), "image/png")
        self.assertEqual(Image.open(io.BytesIO(b)).size, (300, 200))

    def test_resize_rejects_garbage_and_bad_params(self):
        self.assertEqual(self.post("/resize?max=768", b"<html>", "image/png")[0], 400)
        self.assertEqual(self.post("/resize?max=5000", b"x", "image/png")[0], 400)
        self.assertEqual(self.post("/resize?max=abc", b"x", "image/png")[0], 400)

    def test_unknown_paths(self):
        self.assertEqual(self.post("/nope", b"x")[0], 404)


if __name__ == "__main__":
    unittest.main()
