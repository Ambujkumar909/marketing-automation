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


class FakeSpeech:
    name = "fake-whisper"

    def write_down(self, sound, hint=""):
        FakeSpeech.hint = hint
        assert sound.dtype.name == "float32" and sound.ndim == 1
        return [{"at": 0.5, "to": 1.5, "text": "Crunch time"}]


class FakeCutter:
    """Anything that is not the grey backdrop is the subject; `soft` makes every edge unsure."""

    soft = False

    def alpha(self, img):
        import numpy as np

        px = np.asarray(img, np.float32)
        found = (np.abs(px - 128).max(axis=2) > 40).astype(np.float32)
        return found * (0.7 if self.soft else 1.0)


def scene(*boxes, size=(400, 500), hole=None):
    """PNG bytes: red boxes on a grey backdrop, with an optional grey hole inside."""
    from PIL import Image, ImageDraw

    img = Image.new("RGB", size, (128, 128, 128))
    d = ImageDraw.Draw(img)
    for b in boxes:
        d.rectangle(b, fill=(220, 20, 20))
    if hole:
        d.rectangle(hole, fill=(128, 128, 128))
    out = io.BytesIO()
    img.save(out, "PNG")
    return out.getvalue()


class ServiceTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.model = FakeModel()
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), app.make_handler(cls.model, FakeSpeech(), FakeCutter()))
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
            self.assertEqual(json.loads(r.read()), {"ok": True, "model": "fake-e5", "speech": "fake-whisper", "cutout": True})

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


def clip(seconds=10.0, fps=10, size=(180, 320), colours=8, sound=False, rotate=0, container="mp4"):
    """A small clip whose colour changes `colours` times, made with PyAV so no file is needed."""
    import av
    import numpy as np

    buf = io.BytesIO()
    with av.open(buf, "w", format=container) as c:
        v = c.add_stream("libx264" if container != "webm" else "libvpx", rate=fps)
        v.width, v.height, v.pix_fmt = size[0], size[1], "yuv420p"
        a = c.add_stream("aac", rate=16000) if sound else None
        n = int(seconds * fps)
        for i in range(n):
            step = int(i / n * colours)
            pic = np.zeros((size[1], size[0], 3), dtype=np.uint8)
            pic[:] = [(step * 90) % 256, (step * 50 + 40) % 256, 255 - (step * 30) % 256]
            for p in v.encode(av.VideoFrame.from_ndarray(pic, format="rgb24")):
                c.mux(p)
        for p in v.encode():
            c.mux(p)
        if a:
            tone = av.AudioFrame.from_ndarray(np.zeros((1, 16000), dtype=np.float32), format="fltp", layout="mono")
            tone.rate = 16000
            for p in a.encode(tone):
                c.mux(p)
            for p in a.encode():
                c.mux(p)
    return buf.getvalue()


class ClipTest(ServiceTest):
    def read(self, data):
        s, b, _ = self.post("/video", data, "video/mp4")
        return s, json.loads(b)

    def test_frame_times_favour_the_opening(self):
        for d in (0.5, 1, 3, 6, 6.3, 7, 15, 30, 90, 300):
            t = app.frame_times(d)
            self.assertEqual(t[0], 0)
            self.assertEqual(t, sorted(set(t)), d)
            self.assertLessEqual(len(t), app.FRAMES)
            self.assertLess(t[-1], d)
        self.assertEqual(app.frame_times(30)[:4], [0, 1, 2, 3])
        self.assertAlmostEqual(app.frame_times(30)[-1], 29.75)

    def test_clip_gives_frames_and_words(self):
        s, r = self.read(clip(sound=True))
        self.assertEqual(s, 200)
        self.assertAlmostEqual(r["duration"], 10, delta=0.3)
        self.assertGreaterEqual(len(r["frames"]), 5)
        self.assertEqual(r["speech"], "yes")
        self.assertEqual(r["transcript"][0]["text"], "Crunch time")
        from PIL import Image

        import base64
        img = Image.open(io.BytesIO(base64.b64decode(r["frames"][0]["jpeg"])))
        self.assertEqual(img.size, (180, 320))

    def test_the_hint_reaches_the_speech_model_cut_to_size(self):
        self.post("/video?hint=" + "makhana%20" * 40, clip(seconds=1, sound=True), "video/mp4")
        self.assertTrue(FakeSpeech.hint.startswith("makhana makhana") and len(FakeSpeech.hint) == 200)

    def test_a_silent_clip_has_no_speech(self):
        _, r = self.read(clip(seconds=3))
        self.assertEqual((r["speech"], r["transcript"]), ("none", []))

    def test_sound_is_decoded_to_what_whisper_takes(self):
        s = app.sound_of(clip(seconds=2, sound=True))
        self.assertEqual((s.dtype.name, s.ndim), ("float32", 1))
        self.assertAlmostEqual(s.size / app.RATE, 1, delta=0.15)  # the clip carries one second of sound
        self.assertIsNone(app.sound_of(clip(seconds=1)))

    def test_new_words_on_a_still_shot_keep_their_frame(self):
        from PIL import Image, ImageDraw, ImageFont

        import av

        buf = io.BytesIO()
        with av.open(buf, "w", format="mp4") as c:
            v = c.add_stream("libx264", rate=5)
            v.width, v.height, v.pix_fmt = 360, 640, "yuv420p"
            for i in range(25):
                pic = Image.new("RGB", (360, 640), (90, 60, 40))
                ImageDraw.Draw(pic).text((60, 500), "7g protein" if i > 12 else "Wait for it", fill="white", font=ImageFont.load_default(size=30))
                for p in v.encode(av.VideoFrame.from_image(pic)):
                    c.mux(p)
            for p in v.encode():
                c.mux(p)
        _, r = self.read(buf.getvalue())
        self.assertEqual(len(r["frames"]), 2)

    def test_a_still_clip_is_one_frame(self):
        _, r = self.read(clip(colours=1))
        self.assertEqual(len(r["frames"]), 1)

    def test_big_clips_are_shrunk_and_webm_works(self):
        import base64

        from PIL import Image

        _, r = self.read(clip(seconds=2, size=(1080, 1920), colours=2))
        self.assertEqual(max(Image.open(io.BytesIO(base64.b64decode(r["frames"][0]["jpeg"]))).size), app.FRAME_EDGE)
        s, r = self.read(clip(seconds=2, container="webm"))
        self.assertEqual(s, 200)

    def test_bad_clips_are_refused_not_crashed_on(self):
        good = clip(seconds=4)
        for bad in (b"not a video", b"\x00\x00\x00\x18ftypmp42" + b"\x00" * 200, good[: len(good) // 3], b"\x1a\x45\xdf\xa3" + b"\xff" * 100):
            s, r = self.read(bad)
            self.assertEqual(s, 400, bad[:20])
            self.assertIn("error", r)
        s, _ = self.read(clip(seconds=1))
        self.assertEqual(s, 200, "still answering after bad input")

    def test_long_clips_are_refused(self):
        old, app.MAX_SECONDS = app.MAX_SECONDS, 2
        try:
            s, r = self.read(clip(seconds=4, size=(64, 64)))
            self.assertEqual((s, r["error"]), (400, "the clip is longer than 5 minutes"))
        finally:
            app.MAX_SECONDS = old

    def test_speech_failure_keeps_the_frames(self):
        class Broken:
            name = "broken"

            def write_down(self, sound, hint=""):
                raise RuntimeError("boom")

        r = app.read_clip(clip(seconds=2, sound=True), Broken())
        self.assertEqual((r["speech"], bool(r["frames"])), ("unavailable", True))
        self.assertEqual(app.read_clip(clip(seconds=2, sound=True), None)["speech"], "unavailable")


class CutoutTest(ServiceTest):
    def cut(self, data):
        req = urllib.request.Request(self.base + "/cutout", data=data, method="POST")
        with urllib.request.urlopen(req, timeout=20) as r:
            return r.read(), json.loads(r.headers["X-Cutout"])

    def test_the_subject_comes_back_trimmed_with_a_clear_background(self):
        import numpy as np
        from PIL import Image

        png, facts = self.cut(scene((100, 120, 299, 379)))
        img = Image.open(io.BytesIO(png))
        self.assertEqual(img.mode, "RGBA")
        self.assertAlmostEqual(img.width, 200, delta=8)
        self.assertAlmostEqual(img.height, 260, delta=8)
        px = np.asarray(img)
        self.assertEqual(px[130, 100].tolist(), [220, 20, 20, 255], "the pack's own colour is untouched")
        seen = px[px[..., 3] > 30][:, :3]
        self.assertTrue((seen[:, 1] < 40).all(), "no grey halo on the edge")
        self.assertEqual((facts["note"], facts["width"]), ("", img.width))

    def test_a_hole_in_the_print_is_filled(self):
        import numpy as np
        from PIL import Image

        png, _ = self.cut(scene((100, 120, 299, 379), hole=(180, 230, 220, 270)))
        self.assertEqual(np.asarray(Image.open(io.BytesIO(png)))[130, 100, 3], 255)

    def test_what_looks_wrong_is_said(self):
        self.assertIn("touches the edge", self.cut(scene((0, 120, 200, 379)))[1]["note"])
        self.assertIn("more than one subject", self.cut(scene((40, 100, 180, 400), (220, 100, 350, 400)))[1]["note"])
        FakeCutter.soft = True
        try:
            self.assertIn("edges are unclear", self.cut(scene((100, 120, 299, 379)))[1]["note"])
        finally:
            FakeCutter.soft = False

    def test_photos_that_cannot_be_cut_say_why(self):
        for data, why in ((scene(), "no clear subject"), (scene((200, 200, 210, 210)), "too small"), (scene((0, 0, 400, 500)), "no clear subject|fills the whole"), (b"<svg>", "not an image")):
            s, b, _ = self.post("/cutout", data, "image/png")
            self.assertEqual(s, 400)
            self.assertRegex(json.loads(b)["error"], why)

    def test_without_the_model_there_is_no_cutout(self):
        server = ThreadingHTTPServer(("127.0.0.1", 0), app.make_handler(self.model))
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            req = urllib.request.Request(f"http://127.0.0.1:{server.server_address[1]}/cutout", data=scene(), method="POST")
            with self.assertRaises(urllib.error.HTTPError) as e:
                urllib.request.urlopen(req, timeout=5)
            self.assertEqual(e.exception.code, 404)
        finally:
            server.shutdown()


if __name__ == "__main__":
    unittest.main()
