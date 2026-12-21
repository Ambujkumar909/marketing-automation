"""Relay's local ML service: text embeddings and image shrinking, on CPU.

Runs on the owner's own server, on Relay's internal network only. No API tokens are spent here.

  GET  /health                 -> {"ok": true, "model": ...}
  POST /embed/text             {"text": str, "kind": "passage"|"query"} -> {"vector": [384 floats], "model": str}
  POST /resize?max=768         image bytes -> JPEG bytes, long edge at most `max` (fewer image tokens for Claude)
"""
import io
import json
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

MODEL_NAME = os.environ.get("EMBED_MODEL", "intfloat/multilingual-e5-small")
MAX_BODY = 12 * 1024 * 1024
MAX_TEXT = 8000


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


def make_handler(model):
    class Handler(BaseHTTPRequestHandler):
        server_version = "relay-ml"

        def log_message(self, fmt, *args):  # one JSON line per request, no bodies
            print(json.dumps({"ml": True, "path": self.path.split("?")[0], "status": args[1] if len(args) > 1 else None}), flush=True)

        def send(self, status, body, ctype="application/json"):
            if isinstance(body, (dict, list)):
                body = json.dumps(body).encode()
            self.send_response(status)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def body(self):
            n = int(self.headers.get("Content-Length") or 0)
            if n <= 0 or n > MAX_BODY:
                raise ValueError("body missing or too large")
            return self.rfile.read(n)

        def do_GET(self):
            if urlparse(self.path).path == "/health":
                return self.send(200, {"ok": True, "model": model.name})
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
            except (ValueError, json.JSONDecodeError) as e:
                return self.send(400, {"error": str(e)})
            self.send(404, {"error": "not found"})

    return Handler


def main():
    port = int(os.environ.get("PORT", "8090"))
    server = ThreadingHTTPServer(("0.0.0.0", port), make_handler(E5()))
    print(json.dumps({"ml": True, "listening": port, "model": MODEL_NAME}), flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
