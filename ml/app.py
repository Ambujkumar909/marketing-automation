"""Relay's local ML service: text embeddings, image shrinking, clip reading and cutouts, on CPU.

Runs on the owner's own server, on Relay's internal network only. No API tokens are spent here.

  GET  /health                 -> {"ok": true, "model": ...}
  POST /embed/text             {"text": str, "kind": "passage"|"query"} -> {"vector": [384 floats], "model": str}
  POST /resize?max=768         image bytes -> JPEG bytes, long edge at most `max` (fewer image tokens for Claude)
  POST /video?hint=words                MP4, MOV or WebM bytes -> {"duration", "frames": [{"at", "jpeg"}], "transcript":
                               [{"at", "to", "text"}], "speech": "yes"|"none"|"unavailable"}. Nothing is kept.
  POST /cutout                 image bytes -> PNG of the main subject on a clear background, trimmed to it. The header
                               X-Cutout says {"width", "height", "sure": 0-1, "note"}. A person approves it before use.
"""
import base64
import io
import json
import os
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

MODEL_NAME = os.environ.get("EMBED_MODEL", "intfloat/multilingual-e5-small")
MAX_BODY = 12 * 1024 * 1024
MAX_TEXT = 8000
WHISPER = os.environ.get("WHISPER_MODEL", "small")  # "off" reads frames only
CUTOUT = os.environ.get("CUTOUT_MODEL", "/opt/models/birefnet-lite.onnx")  # "off" or a missing file turns cutouts off
CUT_SIZE = 1024  # what the model was trained on
CUT_EDGE = 2000  # enough for a pack at full height on a 1350 px picture
MAX_VIDEO = 50 * 1024 * 1024
MAX_SECONDS = 300
MAX_PIXELS = 4096 * 2304
FRAME_EDGE = 640  # large enough to read on-screen text, about 300 image tokens for an upright clip
FRAMES = 8
SAME = 12  # largest grey difference (0-255) in any 24x24 cell for two frames to count as the same; a new caption is not
RATE = 16000


class E5:
    """multilingual-e5-small. e5 models expect 'query: ' or 'passage: ' in front of the text."""

    def __init__(self, name=MODEL_NAME):
        from sentence_transformers import SentenceTransformer

        self.name = name
        self.model = SentenceTransformer(name, device="cpu")

    def embed(self, text, kind):
        prefix = "query: " if kind == "query" else "passage: "
        return self.model.encode(prefix + text, normalize_embeddings=True).tolist()


def shrink(data, max_edge=768, quality=85):
    """Returns JPEG bytes with the long edge at most max_edge. Raises ValueError for non-images."""
    from PIL import Image

    try:
        img = Image.open(io.BytesIO(data))
        img.load()
    except Exception as e:  # noqa: BLE001 - any decode failure is a bad input
        raise ValueError("not an image") from e
    if img.width * img.height > 50_000_000:
        raise ValueError("image too large")
    img = img.convert("RGB")
    img.thumbnail((max_edge, max_edge))
    out = io.BytesIO()
    img.save(out, "JPEG", quality=quality, optimize=True)
    return out.getvalue()


def frame_times(duration, n=FRAMES):
    """Seconds to look at. The opening decides whether people stay, so the first 3 seconds get half the frames."""
    end = max(0.0, duration - 0.25)
    if end <= 6:
        k = max(2, min(n, int(end * 1.5) + 1))
        return [round(end * i / (k - 1), 2) for i in range(k)]
    opening = [0.0, 1.0, 2.0, 3.0]
    rest = n - len(opening)
    return opening + [round(3 + (end - 3) * i / rest, 2) for i in range(1, rest + 1)]


def _upright(frame):
    img = frame.to_image()
    turn = getattr(frame, "rotation", 0) or 0  # phones store the turn beside the picture
    return img.rotate(turn, expand=True) if turn % 360 else img


def frames_of(data, edge=FRAME_EDGE):
    """(duration, [(at, jpeg)]) with near-identical neighbours dropped, so a still shot is not paid for twice."""
    import av
    from PIL import Image, ImageChops

    try:
        with av.open(io.BytesIO(data)) as c:
            if not c.streams.video:
                raise ValueError("no picture in this file")
            s = c.streams.video[0]
            s.thread_type = "AUTO"
            if s.width * s.height > MAX_PIXELS:
                raise ValueError("the picture is too large")
            seconds = float(c.duration / av.time_base) if c.duration else float((s.duration or 0) * s.time_base)
            if seconds > MAX_SECONDS:
                raise ValueError("the clip is longer than 5 minutes")
            start = float((s.start_time or 0) * s.time_base)
            wanted = frame_times(seconds) if seconds > 0 else [0.0]
            out, last_small = [], None
            for t in wanted:
                c.seek(int((t + start) / s.time_base), stream=s, backward=True)
                pick = None
                for f in c.decode(s):
                    if f.width * f.height > MAX_PIXELS:
                        raise ValueError("the picture is too large")
                    pick = f
                    if f.time is None or f.time - start >= t - 0.02:
                        break
                if pick is None:
                    continue
                img = _upright(pick).convert("RGB")
                img.thumbnail((edge, edge))
                small = img.convert("L").resize((24, 24), Image.BILINEAR)
                if last_small is not None and ImageChops.difference(small, last_small).getextrema()[1] < SAME:
                    continue
                last_small = small
                buf = io.BytesIO()
                img.save(buf, "JPEG", quality=80, optimize=True)
                out.append((t, buf.getvalue()))
    except ValueError:
        raise
    except (av.error.FFmpegError, OSError, OverflowError) as e:
        raise ValueError("the clip could not be read") from e
    if not out:
        raise ValueError("the clip has no readable picture")
    return seconds, out


class Speech:
    """Whisper through faster-whisper (CTranslate2, 8-bit, CPU). Writes speech down with its times."""

    def __init__(self, name=WHISPER):
        from faster_whisper import WhisperModel

        self.name = name
        self.model = WhisperModel(name, device="cpu", compute_type="int8")

    def write_down(self, sound, hint=""):
        # Voice detection first: without it Whisper invents words over music. Unsure segments are dropped.
        # The caption as a hint gets product names right ("makhana", not "macaroni"); fewer fallbacks keep it quick.
        segments, _ = self.model.transcribe(
            sound, vad_filter=True, condition_on_previous_text=False, beam_size=5, temperature=[0.0, 0.4], hotwords=hint or None
        )
        return [
            {"at": round(s.start, 1), "to": round(s.end, 1), "text": s.text.strip()}
            for s in segments
            if s.text.strip() and s.no_speech_prob < 0.6 and s.avg_logprob > -1.0
        ]


def sound_of(data):
    """The clip's sound as 16 kHz mono samples, or None without a sound track.
    Decoded here because faster-whisper 1.2.1's own loader does not work with current PyAV."""
    import av
    import numpy as np

    with av.open(io.BytesIO(data)) as c:
        if not c.streams.audio:
            return None
        to = av.AudioResampler(format="flt", layout="mono", rate=RATE)
        parts, n = [], 0
        for f in c.decode(audio=0):
            for r in to.resample(f):
                parts.append(r.to_ndarray().reshape(-1))
                n += parts[-1].size
            if n > MAX_SECONDS * RATE:
                break
        parts += [r.to_ndarray().reshape(-1) for r in to.resample(None)]
    return np.concatenate(parts) if parts else None


_one_clip = threading.Lock()  # a clip can take every core for a minute; the next one waits


def read_clip(data, speech, hint=""):
    with _one_clip:
        seconds, frames = frames_of(data)
        words, state = [], "unavailable"
        if speech:
            try:
                sound = sound_of(data)
                words = speech.write_down(sound, hint) if sound is not None else []
                state = "yes" if words else "none"
            except Exception as e:  # noqa: BLE001 - frames are still worth having without the words
                print(json.dumps({"ml": True, "level": "error", "speech": type(e).__name__}), flush=True)
    return {
        "duration": round(seconds, 1),
        "frames": [{"at": t, "jpeg": base64.b64encode(b).decode()} for t, b in frames],
        "transcript": words,
        "speech": state,
    }


class Cutout:
    """BiRefNet lite (MIT licence) through ONNX Runtime: finds the main subject. Needs about 7 GB of memory while
    it works, so it is loaded for each picture and let go straight after."""

    def __init__(self, path=CUTOUT):
        self.path, self.lock = path, threading.Lock()

    def alpha(self, img):
        """Mask 0..1 for a square RGB image of CUT_SIZE."""
        import numpy as np
        import onnxruntime as ort

        with self.lock:  # one at a time
            o = ort.SessionOptions()
            o.enable_cpu_mem_arena = False  # hand the memory back
            session = ort.InferenceSession(self.path, o, providers=["CPUExecutionProvider"])
            x = (np.asarray(img, np.float32) / 255 - [0.485, 0.456, 0.406]) / [0.229, 0.224, 0.225]
            y = session.run(None, {session.get_inputs()[0].name: x.transpose(2, 0, 1)[None].astype(np.float32)})[-1]
        return 1 / (1 + np.exp(-np.clip(y[0, 0], -30, 30)))


def cut_out(data, model):
    """(png bytes, facts). The photo is padded to a square with its own edge colour, so nothing is squeezed;
    the largest connected subject is kept, its holes are filled, and edge pixels lose the background's tint."""
    import numpy as np
    from PIL import Image, ImageOps
    from scipy import ndimage

    try:
        img = Image.open(io.BytesIO(data))
        if img.width * img.height > 50_000_000:
            raise ValueError("image too large")
        img = ImageOps.exif_transpose(img).convert("RGB")
    except ValueError:
        raise
    except Exception as e:  # noqa: BLE001 - any decode failure is a bad input
        raise ValueError("not an image") from e
    img.thumbnail((CUT_EDGE, CUT_EDGE))
    w, h = img.size
    side = int(max(w, h) * 1.12)
    px = np.asarray(img)
    edge = np.concatenate([px[0], px[-1], px[:, 0], px[:, -1]])
    square = Image.new("RGB", (side, side), tuple(int(v) for v in np.median(edge, axis=0)))
    ox, oy = (side - w) // 2, (side - h) // 2
    square.paste(img, (ox, oy))
    soft = model.alpha(square.resize((CUT_SIZE, CUT_SIZE), Image.LANCZOS))
    a = np.asarray(Image.fromarray(soft.astype(np.float32)).resize((side, side), Image.BICUBIC))[oy : oy + h, ox : ox + w].clip(0, 1)
    solid = a > 0.5
    parts, n = ndimage.label(solid)
    if not n:
        raise ValueError("no clear subject was found")
    sizes = np.bincount(parts.ravel())
    sizes[0] = 0
    main = parts == sizes.argmax()
    share = float(sizes.max() / solid.size)
    if share < 0.01:
        raise ValueError("the subject is too small in the photo")
    if share > 0.97:
        raise ValueError("the subject fills the whole photo, so there is no background to remove")
    filled = ndimage.binary_fill_holes(main)
    near = ndimage.binary_dilation(filled, iterations=3)
    a = np.where(filled & ~main, 1.0, a) * near
    # Colour of half-clear edge pixels comes from the nearest solid pixel, so no halo of the old background.
    inner = ndimage.binary_erosion(filled, iterations=2)
    if inner.any():
        iy, ix = ndimage.distance_transform_edt(~inner, return_distances=False, return_indices=True)
        fringe = (a > 0) & ~inner
        px = px.copy()
        px[fringe] = px[iy[fringe], ix[fringe]]
    ys, xs = np.where(a > 0.1)
    box = (xs.min(), ys.min(), xs.max() + 1, ys.max() + 1)
    rgba = np.dstack([px, (a * 255).round().astype(np.uint8)])
    out_img = Image.fromarray(rgba, "RGBA").crop(box)
    # How sure: the share of the subject's pixels that are clearly in, not half in.
    sure = float((a[filled] > 0.9).mean())
    notes = []
    if ys.min() <= 1 or xs.min() <= 1 or xs.max() >= w - 2 or ys.max() >= h - 2:
        notes.append("The subject touches the edge of the photo, so part of it may be missing.")
    others = np.sort(sizes)[:-1]
    if others.size and others.max() > sizes.max() * 0.15:
        notes.append("There was more than one subject; only the largest was kept.")
    if sure < 0.9:
        notes.append("Some edges are unclear. Look closely before you approve it.")
    out = io.BytesIO()
    out_img.save(out, "PNG", compress_level=6)
    return out.getvalue(), {"width": out_img.width, "height": out_img.height, "sure": round(sure, 3), "note": " ".join(notes)}


def make_handler(model, speech=None, cutter=None):
    class Handler(BaseHTTPRequestHandler):
        server_version = "relay-ml"

        def log_message(self, fmt, *args):  # one JSON line per request, no bodies
            print(json.dumps({"ml": True, "path": self.path.split("?")[0], "status": args[1] if len(args) > 1 else None}), flush=True)

        def send(self, status, body, ctype="application/json", note=None):
            if isinstance(body, (dict, list)):
                body = json.dumps(body).encode()
            self.send_response(status)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            if note is not None:
                self.send_header("X-Cutout", json.dumps(note))
            self.end_headers()
            self.wfile.write(body)

        def body(self, limit=MAX_BODY):
            n = int(self.headers.get("Content-Length") or 0)
            if n <= 0 or n > limit:
                raise ValueError("body missing or too large")
            return self.rfile.read(n)

        def do_GET(self):
            if urlparse(self.path).path == "/health":
                return self.send(200, {"ok": True, "model": model.name, "speech": speech.name if speech else None, "cutout": bool(cutter)})
            self.send(404, {"error": "not found"})

        def do_POST(self):
            url = urlparse(self.path)
            try:
                if url.path == "/embed/text":
                    req = json.loads(self.body())
                    text = str(req.get("text", ""))[:MAX_TEXT].strip()
                    if not text:
                        return self.send(400, {"error": "text is required"})
                    kind = "query" if req.get("kind") == "query" else "passage"
                    return self.send(200, {"vector": model.embed(text, kind), "model": model.name})
                if url.path == "/resize":
                    edge = int((parse_qs(url.query).get("max") or ["768"])[0])
                    if not 64 <= edge <= 1568:
                        return self.send(400, {"error": "max must be 64 to 1568"})
                    return self.send(200, shrink(self.body(), edge), "image/jpeg")
                if url.path == "/video":
                    hint = parse_qs(url.query).get("hint", [""])[0][:200]
                    return self.send(200, read_clip(self.body(MAX_VIDEO), speech, hint))
                if url.path == "/cutout" and cutter:
                    png, facts = cut_out(self.body(), cutter)
                    return self.send(200, png, "image/png", note=facts)
            except (ValueError, json.JSONDecodeError) as e:
                return self.send(400, {"error": str(e)})
            self.send(404, {"error": "not found"})

    return Handler


def main():
    port = int(os.environ.get("PORT", "8090"))
    server = ThreadingHTTPServer(("0.0.0.0", port), make_handler(E5(), None if WHISPER == "off" else Speech(), Cutout() if CUTOUT != "off" and os.path.exists(CUTOUT) else None))
    print(json.dumps({"ml": True, "listening": port, "model": MODEL_NAME, "speech": WHISPER}), flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
