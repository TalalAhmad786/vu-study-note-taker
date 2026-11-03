# Urdu speech-to-text benchmark: Meta Omnilingual CTC 300M vs Whisper large-v3-turbo, CPU only.
# Two virtualenvs because the models need different NumPy majors.
FROM python:3.12-slim-bookworm

COPY --from=ghcr.io/astral-sh/uv:0.13.1 /uv /usr/local/bin/uv
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/*

# Omnilingual ASR (Apache 2.0). kenlm is optional (LM decoding) and needs a C++ toolchain, so it is skipped.
RUN uv venv /opt/omni --python 3.12 \
 && uv pip install --python /opt/omni --no-cache torch==2.8.0 torchaudio==2.8.0 --index-url https://download.pytorch.org/whl/cpu \
 && uv pip install --python /opt/omni --no-cache "fairseq2[arrow]==0.6" pyarrow==20.0.0 numpy==1.26.4 numba==0.68.0 \
      pandas==3.0.6 polars==2.0.0 soundfile==0.13.1 \
 && uv pip install --python /opt/omni --no-cache --no-deps omnilingual-asr==0.2.0 \
      "https://fair.pkg.atmeta.com/fairseq2/whl/pt2.8.0/cpu/fairseq2n/fairseq2n-0.6%2Bcpu-cp312-cp312-manylinux_2_28_x86_64.whl"

# faster-whisper (MIT). av pinned: newer PyAV dropped an argument faster-whisper 1.2.1 passes.
RUN uv venv /opt/fw --python 3.12 \
 && uv pip install --python /opt/fw --no-cache faster-whisper==1.2.1 ctranslate2==4.8.2 av==18.1.0 soundfile==0.13.1

WORKDIR /bench
COPY bench.py hybrid.py run.sh ./
ENV FAIRSEQ2_CACHE_DIR=/models/fairseq2 HF_HOME=/models/hf HF_HUB_DISABLE_TELEMETRY=1 PYTHONUNBUFFERED=1
ENTRYPOINT ["bash", "/bench/run.sh"]
