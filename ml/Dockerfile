# Relay ML service: a small multilingual text-embedding model, image shrinking, clip reading and cutouts, CPU only.
# Build once on the owner's server; the models are baked in, so the container needs no internet.
FROM python:3.12-slim@sha256:d348349087e79cfc52b4a3eda389c62ff9cee8f71f01cafb9e0f4e3e7eb70c14
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 HF_HOME=/opt/hf
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir --extra-index-url https://download.pytorch.org/whl/cpu -r requirements.txt
RUN python -c "from sentence_transformers import SentenceTransformer; SentenceTransformer('intfloat/multilingual-e5-small')"
# Speech model: small (about 480 MB) handles Hindi, English and a mix; base is faster and
# less exact; off reads frames only. Set WHISPER_MODEL before docker compose --profile ml up -d --build.
ARG WHISPER_MODEL=small
ENV WHISPER_MODEL=$WHISPER_MODEL
RUN [ "$WHISPER_MODEL" = off ] || python -c "import os; from faster_whisper import WhisperModel; WhisperModel(os.environ['WHISPER_MODEL'], device='cpu', compute_type='int8')"
# Cutouts are off unless asked for: BiRefNet lite (MIT licence, 224 MB) needs about 7 GB of memory for the
# ten seconds it works. A pack PNG with a clear background from the designer needs none of this.
ARG CUTOUT=off
ARG CUTOUT_URL=https://huggingface.co/onnx-community/BiRefNet_lite-ONNX/resolve/de15b22ba131738a16dff04aab8bdf8dc32e3ac1/onnx/model.onnx
ARG CUTOUT_SHA256=5600024376f572a557870a5eb0afb1e5961636bef4e1e22132025467d0f03333
RUN [ "$CUTOUT" = off ] || python -c "import hashlib, os, sys, urllib.request as u; os.makedirs('/opt/models', exist_ok=True); p, _ = u.urlretrieve(sys.argv[1], '/opt/models/birefnet-lite.onnx'); h = hashlib.sha256(open(p, 'rb').read()).hexdigest(); sys.exit(0 if h == sys.argv[2] else 'the cutout model does not match its hash: ' + h)" "$CUTOUT_URL" "$CUTOUT_SHA256"
COPY app.py .
ENV HF_HUB_OFFLINE=1 TRANSFORMERS_OFFLINE=1
RUN useradd --uid 10001 --no-create-home relay && chown -R relay /opt/hf
USER relay
EXPOSE 8090
HEALTHCHECK --interval=30s --timeout=5s CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8090/health', timeout=3)"
CMD ["python", "app.py"]
