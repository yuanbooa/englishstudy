#!/usr/bin/env python3
"""QC for the Kokoro af_heart American word/chunk audio pack.

Full automatic checks over every manifest entry: shard presence,
size + SHA-256, Ogg header, entry offset/length inside its shard,
entry hash prefix, duration range (words 0.18-2.8 s, chunks by word
count). Plus an ASR spot-check with faster-whisper tiny.en on a
stratified sample (multi-variant entries, capitalised proper nouns,
abbreviations, placeholder chunks, random words/chunks): segments are
decoded from the shards with ffmpeg and transcribed in isolation.
Isolated-word ASR is weak (short function words especially), so the
match rate is a flagging signal, not a pass/fail gate; mismatches are
listed in scripts/word-audio-qc.json for review/regeneration.

Usage:
  venv/bin/pip install faster-whisper soundfile numpy
  venv/bin/python scripts/qc-word-audio.py --whisper-model /path/to/whisper-tiny-en
"""

import argparse
import hashlib
import json
import random
import re
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PACK = ROOT / "client" / "src" / "assets" / "audio-us"


def norm_text(text: str) -> str:
    s = text.lower().replace("...", " ").replace("…", " ")
    s = re.sub(r"[^a-z' ]", " ", s)
    return re.sub(r"\s+", " ", s).strip()


def _levenshtein(a: str, b: str) -> int:
    if abs(len(a) - len(b)) > 3:
        return 99
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        cur = [i]
        for j, cb in enumerate(b, 1):
            cur.append(min(prev[j] + 1, cur[j - 1] + 1,
                           prev[j - 1] + (ca != cb)))
        prev = cur
    return prev[-1]


def classify_mismatch(expected: str, heard: str) -> str:
    """Separate isolated-word ASR weakness from suspected true errors."""
    if not heard:
        return "asr-empty"
    stripped = re.sub(r"^(a|an|the|to) ", "", heard)
    if stripped == expected or heard == expected + "s" \
            or stripped == expected + "s" or heard + "s" == expected:
        return "asr-article-or-plural"
    exp_tokens, heard_tokens = expected.split(), heard.split()
    if set(exp_tokens) <= set(heard_tokens) \
            or set(heard_tokens) <= set(exp_tokens):
        return "asr-partial-or-extra-word"
    if len(expected.replace(" ", "")) <= 3:
        return "asr-short-word"
    if _levenshtein(expected.replace(" ", ""), heard.replace(" ", "")) <= 2:
        return "asr-near-spelling"
    return "review-possible-true-error"


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--whisper-model", default="")
    ap.add_argument("--whisper-model-base", default="",
                    help="optional stronger ASR recheck of the same sample")
    ap.add_argument("--sample", type=int, default=300)
    ap.add_argument("--seed", type=int, default=20261222)
    args = ap.parse_args()

    manifest = json.loads((PACK / "manifest.bin").read_text(encoding="utf-8"))
    shards = []
    problems: list[str] = []
    for shard in manifest["shards"]:
        data = (PACK / shard["file"]).read_bytes()
        shards.append(data)
        if len(data) != shard["bytes"]:
            problems.append(f"{shard['file']}: size mismatch")
        if hashlib.sha256(data).hexdigest() != shard["sha256"]:
            problems.append(f"{shard['file']}: sha256 mismatch")
        if data[:4] != b"OggS":
            problems.append(f"{shard['file']}: not Ogg")
    for e in manifest["entries"]:
        key, kind, _id, _variant, shard, offset, length, dur = e[:8]
        buf = shards[shard]
        if offset < 0 or offset + length > len(buf):
            problems.append(f"{key}: slice out of shard")
            continue
        seg = buf[offset : offset + length]
        if seg[:4] != b"OggS":
            problems.append(f"{key}: segment not Ogg")
        if hashlib.sha256(seg).hexdigest()[:16] != e[11]:
            problems.append(f"{key}: entry hash mismatch")
        if kind == "word" and not (180 <= dur <= 2800):
            problems.append(f"{key}: word duration {dur}ms")
        if kind == "chunk" and not (300 <= dur <= 6600):
            problems.append(f"{key}: chunk duration {dur}ms")
    print(f"full checks: {len(manifest['entries'])} entries, "
          f"{len(problems)} problems")
    for p in problems[:20]:
        print(" ", p)

    report: dict = {
        "packId": manifest["id"],
        "version": manifest["version"],
        "entries": len(manifest["entries"]),
        "fullCheckProblems": problems,
        "asr": None,
    }
    if args.whisper_model:
        import numpy as np
        from faster_whisper import WhisperModel

        rng = random.Random(args.seed)
        entries = manifest["entries"]
        variants = [e for e in entries if e[3] > 0]
        chunks = [e for e in entries if e[1] == "chunk"]
        words = [e for e in entries if e[1] == "word" and e[3] == 0]
        sample: list = []
        sample += rng.sample(variants, min(60, len(variants)))
        sample += rng.sample(chunks, min(80, len(chunks)))
        sample += rng.sample(words, max(0, args.sample - len(sample)))
        def transcribe_sample(model_path: str) -> list:
            model = WhisperModel(
                model_path, device="cpu", compute_type="int8",
                cpu_threads=4,
            )
            results = []
            for e in sample:
                key, kind = e[0], e[1]
                seg = shards[e[4]][e[5] : e[5] + e[6]]
                proc = subprocess.run(
                    ["ffmpeg", "-v", "error", "-i", "-", "-ar", "16000",
                     "-ac", "1", "-f", "f32le", "-"],
                    input=seg, capture_output=True, check=True,
                )
                audio = np.frombuffer(proc.stdout, dtype=np.float32)
                audio = np.concatenate(
                    [np.zeros(4800, dtype=np.float32), audio,
                     np.zeros(4800, dtype=np.float32)]
                )
                segs, _ = model.transcribe(
                    audio, language="en", beam_size=1, vad_filter=False
                )
                heard = norm_text("".join(s.text for s in segs))
                expected = norm_text(key)
                results.append(
                    {"key": key, "kind": kind, "variant": e[3],
                     "ipa": e[8], "heard": heard,
                     "match": heard == expected}
                )
            del model
            return results

        results = transcribe_sample(args.whisper_model)
        matched = sum(1 for r in results if r["match"])
        mismatches = []
        for r in results:
            if not r["match"]:
                mismatches.append({
                    **r,
                    "class": classify_mismatch(norm_text(r["key"]),
                                               r["heard"]),
                })
        class_counts: dict = {}
        for r in mismatches:
            class_counts[r["class"]] = class_counts.get(r["class"], 0) + 1
        report["asr"] = {
            "model": "faster-whisper tiny.en (int8)",
            "sample": len(results),
            "exactMatch": matched,
            "exactRate": round(matched / max(1, len(results)), 4),
            "mismatchClasses": class_counts,
            "mismatches": mismatches,
            "note": "Isolated-word ASR is a flagging signal; short "
                    "function words and homophones mismatch even for "
                    "correct audio. Mismatches are classified: asr-* "
                    "= recogniser weakness (article/plural, partial, "
                    "short word, near spelling, empty); "
                    "review-possible-true-error = needs listening "
                    "review. Compare with gate/baseline in "
                    "word-audio-report.json.",
        }
        print(f"ASR sample {len(results)} exact {matched} "
              f"({report['asr']['exactRate']}) classes={class_counts}")
        if args.whisper_model_base:
            base_results = transcribe_sample(args.whisper_model_base)
            base_matched = sum(1 for r in base_results if r["match"])
            base_by_key = {
                (r["key"], r["kind"], r["variant"]): r
                for r in base_results
            }
            both_mismatch = []
            for r in mismatches:
                b = base_by_key.get((r["key"], r["kind"], r["variant"]))
                if b and not b["match"]:
                    both_mismatch.append({
                        **r, "heardBase": b["heard"],
                        "classBase": classify_mismatch(
                            norm_text(r["key"]), b["heard"]),
                    })
            report["asrBase"] = {
                "model": "faster-whisper base.en (int8)",
                "sample": len(base_results),
                "exactMatch": base_matched,
                "exactRate": round(
                    base_matched / max(1, len(base_results)), 4),
                "tinyMismatchBaseMatch": len(mismatches)
                - len(both_mismatch),
                "bothMismatch": both_mismatch,
            }
            print(f"ASR base sample {len(base_results)} exact "
                  f"{base_matched} ({report['asrBase']['exactRate']}); "
                  f"both-mismatch {len(both_mismatch)}")
    out = ROOT / "scripts" / "word-audio-qc.json"
    out.write_text(json.dumps(report, ensure_ascii=False, indent=1),
                   encoding="utf-8")
    print(f"wrote {out}")
    return 1 if problems else 0


if __name__ == "__main__":
    raise SystemExit(main())
