"""Hybrid pass: both engines on the same ~30 s pieces, so they can be cross-checked piece by piece.

  hybrid.py omni    <in.wav> <pieces.json>   # cut audio, run Omnilingual, record language per piece
  hybrid.py whisper <in.wav> <pieces.json>   # run Whisper per piece in the language Omnilingual heard

Omnilingual (CTC) cannot skip or summarise speech, and its script tells us what was spoken:
Arabic/Devanagari letters = Urdu, Latin = English. Whisper is then told that language, so it
transcribes instead of silently translating (which is how it dropped content before).
"""
import json, os, sys, time
import numpy as np
import soundfile as sf
from bench import SR, chunk


def urdu_share(text):
    letters = [c for c in text if c.isalpha()]
    if not letters:
        return 0.0
    return sum(1 for c in letters if "؀" <= c <= "ۿ" or "ऀ" <= c <= "ॿ") / len(letters)


def run_omni(audio, path):
    import torch
    from omnilingual_asr.models.inference.pipeline import ASRInferencePipeline
    torch.set_num_threads(os.cpu_count())
    pipe = ASRInferencePipeline(model_card="omniASR_CTC_300M_v2", device="cpu", dtype=torch.float32)
    t0 = time.time()
    pieces, start = [], 0
    for p in chunk(audio):
        pieces.append({"start": round(start / SR, 2), "end": round((start + len(p)) / SR, 2)})
        start += len(p)
    with torch.inference_mode():
        texts = pipe.transcribe([{"waveform": audio[int(p["start"] * SR):int(p["end"] * SR)], "sample_rate": SR}
                                 for p in pieces], batch_size=4)
    for p, t in zip(pieces, texts):
        share = urdu_share(t)
        p.update(omni=t, urdu_share=round(share, 2), lang="ur" if share >= 0.3 else "en")
    json.dump(pieces, open(path, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    return time.time() - t0


def run_whisper(audio, path):
    from faster_whisper import WhisperModel
    m = WhisperModel("large-v3-turbo", device="cpu", compute_type="int8", cpu_threads=os.cpu_count())
    pieces = json.load(open(path, encoding="utf-8"))
    t0 = time.time()
    for p in pieces:
        clip = audio[int(p["start"] * SR):int(p["end"] * SR)]
        # Temperature fallback re-decodes a piece that loops or has low confidence.
        segs, _ = m.transcribe(clip, language=p["lang"], task="transcribe", beam_size=5,
                               temperature=[0.0, 0.2, 0.4, 0.6, 0.8], condition_on_previous_text=False,
                               vad_filter=False, no_repeat_ngram_size=3)
        segs = list(segs)
        p["whisper"] = " ".join(s.text.strip() for s in segs)
        p["whisper_logprob"] = round(float(np.mean([s.avg_logprob for s in segs])), 2) if segs else None
    json.dump(pieces, open(path, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    return time.time() - t0


def main():
    which, wav, path = sys.argv[1:4]
    audio, sr = sf.read(wav, dtype="float32")
    assert sr == SR, f"expected {SR} Hz, got {sr}"
    wall = (run_omni if which == "omni" else run_whisper)(audio, path)
    dur = len(audio) / SR
    print(json.dumps({"step": f"hybrid-{which}", "audio_min": round(dur / 60, 1), "seconds": round(wall),
                      "x_realtime": round(dur / wall, 2)}))


if __name__ == "__main__":
    main()
