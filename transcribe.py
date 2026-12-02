#!/usr/bin/env python3
"""audio -> words.json (segments with word timestamps).

Usage: transcribe.py <audio> <words.json> --language <code|auto>
       transcribe.py --download --language <code|auto>     (fetch the model and stop)

Run by bin/process inside the venv (FEEDBACK_RECORDER_VENV); never interactive and it never reads the saved language
(bin/process passes it). Reads vocabulary.txt next to this file as the initial prompt, else vocabulary.example.txt.
Output format: type Words in extension/lib/schema.js. Device: CUDA when present, else the CPU (much slower).
COUPLING: downloads the large-v3-turbo model from the Hugging Face Hub (into the Hugging Face cache); reads vocabulary.txt.
"""
import argparse
import json
import sys
import time
from pathlib import Path

MODEL = "large-v3-turbo"
HERE = Path(__file__).parent


def vocabulary_prompt() -> str:
    """vocabulary.txt if it exists (the user's own, git-ignored), else the shipped example; '#' lines are comments."""
    path = HERE / "vocabulary.txt"
    if not path.exists():
        path = HERE / "vocabulary.example.txt"
    lines = (line.strip() for line in path.read_text(encoding="utf-8").splitlines())
    return ", ".join(line for line in lines if line and not line.startswith("#"))


def check_language(language: str) -> None:
    """Whisper's own list is the authority; the import is lazy so --help and usage errors need no model library."""
    from faster_whisper.tokenizer import _LANGUAGE_CODES

    if language != "auto" and language not in _LANGUAGE_CODES:
        sys.exit(f"transcribe.py: unknown language code {language!r} (Whisper knows: auto, {', '.join(_LANGUAGE_CODES)})")


def download() -> None:
    from faster_whisper import download_model

    print(f"downloading {MODEL} ...", flush=True)
    print(f"model at {download_model(MODEL)}")


def main(audio: str, out: str, language: str) -> None:
    from faster_whisper import WhisperModel

    prompt = vocabulary_prompt()
    t0 = time.time()
    model = WhisperModel(MODEL, device="auto", compute_type="int8")
    print(f"load {time.time() - t0:.1f} s")

    t1 = time.time()
    segments, info = model.transcribe(
        audio,
        language=None if language == "auto" else language,
        word_timestamps=True,
        vad_filter=True,
        condition_on_previous_text=False,
        initial_prompt=prompt,
    )
    result = []
    for seg in segments:
        words = [
            {"w": w.word.strip(), "start": round(w.start, 2), "end": round(w.end, 2), "p": round(w.probability, 2)}
            for w in (seg.words or [])
        ]
        result.append({"start": round(seg.start, 2), "end": round(seg.end, 2), "words": words})
    elapsed = time.time() - t1
    spoken = info.language if language == "auto" else language
    Path(out).write_text(
        json.dumps({"version": 1, "model": MODEL, "language": spoken, "segments": result}, ensure_ascii=False, indent=1),
        encoding="utf-8",
    )
    print(f"audio {info.duration:.1f} s, transcription {elapsed:.1f} s, real-time factor {elapsed / max(info.duration, 0.001):.3f}")
    print(f"segments {len(result)}, written {out}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(prog="transcribe.py")
    parser.add_argument("audio", nargs="?")
    parser.add_argument("out", nargs="?")
    parser.add_argument("--language", required=True, help="Whisper language code, or auto to detect")
    parser.add_argument("--download", action="store_true", help="download the model and exit")
    a = parser.parse_args()
    if a.download:
        if a.audio or a.out:
            parser.error("--download takes no audio and no output path")
        check_language(a.language)
        download()
    else:
        if not (a.audio and a.out):
            parser.error("usage: transcribe.py <audio> <words.json> --language <code|auto>")
        check_language(a.language)
        main(a.audio, a.out, a.language)
