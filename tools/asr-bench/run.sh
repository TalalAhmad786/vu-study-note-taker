#!/usr/bin/env bash
# Usage (inside the container): run.sh /work/<audio file> [omni|whisper|both|hybrid]
set -euo pipefail
IN="${1:?usage: run.sh /work/<audio file> [omni|whisper|both|hybrid]}"
WHICH="${2:-both}"
OUT=/work/out
mkdir -p "$OUT"

echo "CPU: $(grep -m1 'model name' /proc/cpuinfo | cut -d: -f2 | xargs) | cores visible: $(nproc)"
ffmpeg -nostdin -loglevel error -y -i "$IN" -ac 1 -ar 16000 -c:a pcm_s16le /tmp/in.wav
echo "First run downloads the models (~1.3 GB + ~1.6 GB) into the asr-models volume."

if [ "$WHICH" = omni ] || [ "$WHICH" = both ]; then
  /opt/omni/bin/python /bench/bench.py omni /tmp/in.wav "$OUT/omnilingual.txt" 2> "$OUT/omnilingual.log" | tee -a "$OUT/results.jsonl"
fi
if [ "$WHICH" = whisper ] || [ "$WHICH" = both ]; then
  /opt/fw/bin/python /bench/bench.py whisper /tmp/in.wav "$OUT/whisper-turbo.txt" 2> "$OUT/whisper.log" | tee -a "$OUT/results.jsonl"
fi
if [ "$WHICH" = hybrid ]; then
  /opt/omni/bin/python /bench/hybrid.py omni /tmp/in.wav "$OUT/pieces.json" 2> "$OUT/hybrid-omni.log" | tee -a "$OUT/results.jsonl"
  /opt/fw/bin/python /bench/hybrid.py whisper /tmp/in.wav "$OUT/pieces.json" 2> "$OUT/hybrid-whisper.log" | tee -a "$OUT/results.jsonl"
  echo "Pieces: $OUT/pieces.json"; exit 0
fi
echo "Transcripts: $OUT/omnilingual.txt  $OUT/whisper-turbo.txt"
