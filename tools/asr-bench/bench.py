"""Transcribe one 16 kHz mono WAV and report speed. Usage: bench.py omni|whisper <in.wav> <out.txt>"""
import json, os, sys, time
import numpy as np
import soundfile as sf

SR = 16000


def chunk(audio, max_s=30.0, min_s=18.0, frame_s=0.03):
    """Split long audio into <=30 s pieces, cutting at the quietest 30 ms frame between 18 and 30 s."""
    f = int(frame_s * SR)
    out, start = [], 0
    while len(audio) - start > max_s * SR:
        lo, hi = start + int(min_s * SR), start + int(max_s * SR)
        frames = audio[lo:hi][: (hi - lo) // f * f].reshape(-1, f)
        cut = lo + int(np.argmin((frames ** 2).mean(1))) * f + f // 2
        out.append(audio[start:cut])
        start = cut
    out.append(audio[start:])
    return out


def main():
    which, wav, out = sys.argv[1:4]
    audio, sr = sf.read(wav, dtype="float32")
    assert sr == SR, f"expected {SR} Hz, got {sr}"
    threads = os.cpu_count()

    t_load = time.time()
    if which == "omni":
        import torch
        from omnilingual_asr.models.inference.pipeline import ASRInferencePipeline
        torch.set_num_threads(threads)
        pipe = ASRInferencePipeline(model_card="omniASR_CTC_300M_v2", device="cpu", dtype=torch.float32)
        load = time.time() - t_load
        t0 = time.time()
        pieces = chunk(audio)
        with torch.inference_mode():
            texts = pipe.transcribe([{"waveform": p, "sample_rate": SR} for p in pieces], batch_size=4)
        text = "\n".join(texts)
        model = "Omnilingual CTC 300M"
    else:
        from faster_whisper import WhisperModel, BatchedInferencePipeline
        m = WhisperModel("large-v3-turbo", device="cpu", compute_type="int8", cpu_threads=threads)
        load = time.time() - t_load
        t0 = time.time()
        # VU lectures switch between Urdu and English, so detect the language per segment:
        # forcing "ur" on English speech makes Whisper loop ("dear dear dear ...").
        segs, _ = BatchedInferencePipeline(m).transcribe(audio, multilingual=True, batch_size=8, beam_size=5)
        text = "\n".join(s.text.strip() for s in segs)
        model = "Whisper large-v3-turbo (int8)"
    wall = time.time() - t0

    with open(out, "w", encoding="utf-8") as fh:
        fh.write(text)
    dur = len(audio) / SR
    print(json.dumps({"model": model, "audio_min": round(dur / 60, 1), "seconds": round(wall),
                      "x_realtime": round(dur / wall, 2), "load_s": round(load), "threads": threads,
                      "words": len(text.split())}, ensure_ascii=False))


if __name__ == "__main__":
    main()
