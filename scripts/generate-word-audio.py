#!/usr/bin/env python3
"""Generate the Kokoro af_heart American-English word/chunk audio pack.

Scope (2026-12-22, voice approved by the user after audition):
  - 11,000 words (every ipaUs variant; 262 words have a second variant)
  - 1,100 chunks (ipaUs phrase transcription)
  - Kokoro-82M (Apache-2.0 weights + voices), voice af_heart, en-us
  - words at speed 0.92 (citation form), chunks at 0.95 (connected,
    slightly slower than sentence TTS)
  - phoneme-fed from the CMUdict-checked ipaUs so audio matches the IPA
    shown in the UI; text-fed fallback only when phoneme synthesis
    fails or produces out-of-range audio (every fallback is registered
    in scripts/word-audio-report.json)
  - per-entry silence trim + peak normalisation to -1 dBFS (gain capped
    at +12 dB), encoded Opus 24 kbps mono 24 kHz (Ogg container)
  - entries concatenated into ~1.6 MB shard files under
    client/src/assets/audio-us/ plus manifest.bin (JSON) with
    id/text/ipa/phonemes/shard/offset/length/duration/hash per entry
    and a full SHA-256 per shard. The client downloads shards on
    demand into IndexedDB and slices entries out by offset; nothing
    audio-sized enters the JS bundle.

IPA -> Kokoro/misaki phoneme mapping (map_ipa below):
  tʃ->ʧ, dʒ->ʤ; r->ɹ; ɝ(ː)->ɜɹ (ɝ is not in Kokoro's vocab and
  would be silently dropped); stressed ˈər->ˈɜɹ, unstressed ər->ɚ;
  e->ɛ except in the diphthong eɪ; length marks dropped (iː->i,
  uː->u, ɑː->ɑ, ɔː->ɔ, misaki convention); syllable dots and the
  voicing diacritic removed; intervocalic t before an unstressed
  vowel -> ɾ (flap, AmE surface form: water/city/better); stress
  marks moved to immediately before the vowel nucleus (misaki
  convention); a single word with no stress mark and a full vowel
  gains ˈ (citation form), weak forms (only ə/ɚ) stay bare.
  Chunk IPA is already the readable form (slots/placeholders such as
  "Can I have...?" transcribe as /kæn aɪ hæv/), so chunks are
  phoneme-fed as written.

Generation method (measured on the build cell, 1.5 shared CPU cores):
single-word synthesis costs 3.3-3.9 s/entry (fp16/fp32 ONNX) — 8+
hours for the full pack. Entries are therefore synthesised in list
batches: phonemes joined with ". " (each entry its own sentence,
batch <= 480 phoneme tokens), split back out by the model's own
per-token predicted durations (exposed as a second graph output),
with 3-frame head / 2-frame tail padding before silence trim.
Multi-variant entries, capitalised proper nouns and abbreviations
are generated singly (citation form, heteronym safety); any batch
segment failing duration/peak QC is regenerated singly and
registered in the report. List-context segments are shorter than
single-word citation audio (less final lengthening); this trade-off
and the ASR spot-check rates are recorded in the report.

Pack v2 (2026-12-22) model: official kokoro-v1.0.fp16.onnx weights
(thewh1teagle/kokoro-onnx release of hexgrad/Kokoro-82M), used
unmodified except exposing the existing /encoder/Round_output_0
(pred_dur) tensor as a second graph output for segment splitting —
initializer hash identical to the official file and audio output
bit-identical on probe inputs. No quantisation/distillation: pack
v1 was generated with a self-made static QDQ int8 graph and failed
ASR spot-check (tiny.en exact match 88/260; same 30-word subset
fp16 singles 20/30 vs QDQ 6/30), so v1 was rejected and the pack
regenerated at fp16. Pre-generation gate for v2 (same harness):
30-word subset fp16 list-batch 23/30 vs fp16 singles 20/30 and
official int8 singles 20/30; 260-entry stratified sample gate and
final QC rates are recorded in scripts/word-audio-report.json.

Reproduce:
  python3 -m venv venv && venv/bin/pip install kokoro-onnx soundfile numpy onnx
  # model files (hexgrad/Kokoro-82M via thewh1teagle/kokoro-onnx releases):
  #   kokoro-v1.0.fp16.onnx + voices-v1.0.bin
  # add /encoder/Round_output_0 (pred_dur) as a second graph output
  #   -> kokoro-fp16-dur.onnx (weights untouched, see above)
  venv/bin/python scripts/generate-word-audio.py \
      --model kokoro-fp16-dur.onnx --voices voices-v1.0.bin

Generation is resumable: per-entry .opus files + meta JSON live in the
work directory; rerunning skips finished entries/batches. Assembly
(shards + manifest + report) always reruns.
"""

import argparse
import hashlib
import json
import os
import re
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ASSETS = ROOT / "client" / "src" / "assets" / "audio-us"
REPORT = ROOT / "scripts" / "word-audio-report.json"
PACK_ID = "kokoro-af-heart-us-v1"
PACK_VERSION = 2
VOICE = "af_heart"
WORD_SPEED = 0.92
CHUNK_SPEED = 0.95
SHARD_TARGET_BYTES = 1_600_000

VOWELS = "iɪeɛæɑɔʊuʌəɚɜa"
FULL_VOWELS = "iɪɛæɑɔʊuʌɜa"


def map_ipa(ipa: str, *, single_word: bool) -> str:
    """Dataset ipaUs (dictionary broad transcription) -> Kokoro phonemes."""
    s = ipa.strip().strip("/").strip()
    s = s.replace(".", "")
    s = s.replace("t̬", "ɾ").replace("̬", "")
    s = s.replace("tʃ", "ʧ").replace("dʒ", "ʤ")
    s = re.sub(r"([ˈˌ])ər", r"\1ɜɹ", s)
    s = s.replace("ər", "ɚ")
    s = s.replace("ɝː", "ɜɹ").replace("ɝ", "ɜɹ")
    s = s.replace("ɜː", "ɜ")
    s = s.replace("r", "ɹ")
    s = s.replace("eɪ", "\x00").replace("e", "ɛ").replace("\x00", "eɪ")
    s = s.replace("ː", "")
    # Flap: t between a vowel and an unstressed vowel.
    out = []
    for i, ch in enumerate(s):
        if (
            ch == "t"
            and 0 < i < len(s) - 1
            and s[i - 1] in VOWELS
            and s[i + 1] in VOWELS
        ):
            out.append("ɾ")
        else:
            out.append(ch)
    s = re.sub(r"\s+", " ", "".join(out)).strip()
    if single_word and "ˈ" not in s and "ˌ" not in s:
        if any(ch in FULL_VOWELS for ch in s):
            s = "ˈ" + s
    # Stress immediately before the vowel nucleus (misaki convention).
    s = re.sub(
        r"([ˈˌ])([^iɪeɛæɑɔʊuʌəɚɜa\sˈˌ]+)(?=[iɪeɛæɑɔʊuʌəɚɜa])",
        lambda m: m.group(2) + m.group(1),
        s,
    )
    return s


def norm_key(text: str) -> str:
    s = text.strip().lower().replace("’", "'")
    s = s.replace("...", " ").replace("…", " ")
    s = re.sub(r"\s+", " ", s).strip(" .!?")
    return s


def load_dataset(work: Path) -> dict:
    """Extract words/chunks (with corrected ipaUs) via the server dataset."""
    cache = work / "dataset.json"
    if cache.exists():
        return json.loads(cache.read_text(encoding="utf-8"))
    snippet = work / "extract.ts"
    snippet.write_text(
        'import { dataset } from "%s/server/src/dataset";\n'
        "const ds = await dataset();\n"
        "const out = {\n"
        "  words: ds.words.map(w => ({id: w.id, word: w.word, ipaUs: w.ipaUs})),\n"
        "  chunks: ds.chunks.map(c => ({id: c.id, chunk: c.chunk, ipaUs: c.ipaUs})),\n"
        "};\n"
        'await Bun.write("%s", JSON.stringify(out));\n'
        "console.log(ds.words.length, ds.chunks.length);\n"
        % (ROOT.as_posix(), cache.as_posix()),
        encoding="utf-8",
    )
    subprocess.run(["bun", str(snippet)], cwd=ROOT, check=True)
    return json.loads(cache.read_text(encoding="utf-8"))


def build_entries(ds: dict) -> list[dict]:
    entries: list[dict] = []
    for w in ds["words"]:
        variants = [v.strip() for v in w["ipaUs"].split(";") if v.strip()]
        for vi, ipa in enumerate(variants):
            entries.append(
                {
                    "key": norm_key(w["word"]),
                    "kind": "word",
                    "id": w["id"],
                    "text": w["word"],
                    "variant": vi,
                    "ipa": ipa,
                    "phonemes": map_ipa(ipa, single_word=True),
                    "speed": WORD_SPEED,
                }
            )
    for c in ds["chunks"]:
        variants = [v.strip() for v in c["ipaUs"].split(";") if v.strip()]
        for vi, ipa in enumerate(variants):
            entries.append(
                {
                    "key": norm_key(c["chunk"]),
                    "kind": "chunk",
                    "id": c["id"],
                    "text": c["chunk"],
                    "variant": vi,
                    "ipa": ipa,
                    "phonemes": map_ipa(ipa, single_word=False),
                    "speed": CHUNK_SPEED,
                }
            )
    return entries


# ---------------- generation ----------------

def _trim_and_normalize(samples, sr: int):
    import numpy as np

    peak = float(np.max(np.abs(samples))) if len(samples) else 0.0
    if peak <= 0:
        return samples, peak, 0.0
    thresh = max(0.004, peak * 0.02)
    idx = np.flatnonzero(np.abs(samples) > thresh)
    if len(idx):
        pad = int(sr * 0.03)
        start = max(0, int(idx[0]) - pad)
        end = min(len(samples), int(idx[-1]) + pad + 1)
        samples = samples[start:end]
    peak = float(np.max(np.abs(samples)))
    gain = min(0.891 / peak, 4.0)  # -1 dBFS, gain capped at +12 dB
    samples = (samples * gain).astype(np.float32)
    rms = float(np.sqrt(np.mean(np.square(samples)))) if len(samples) else 0.0
    return samples, float(np.max(np.abs(samples))), rms


def _encode_opus(samples, sr: int) -> bytes:
    proc = subprocess.run(
        [
            "ffmpeg", "-v", "error", "-f", "f32le", "-ar", str(sr),
            "-ac", "1", "-i", "-", "-c:a", "libopus", "-b:a", "24k",
            "-application", "voip", "-frame_duration", "20",
            "-f", "ogg", "-",
        ],
        input=samples.astype("<f4").tobytes(),
        capture_output=True,
        check=True,
    )
    return proc.stdout


def _duration_ok(entry: dict, seconds: float) -> bool:
    if entry["kind"] == "word":
        return 0.18 <= seconds <= 2.8
    words = max(1, len(entry["text"].split()))
    return 0.3 <= seconds <= 1.2 + 0.9 * words


class Generator:
    """Kokoro fp16 ONNX session with pred_dur output; batch + single."""

    def __init__(self, model: str, voices: str):
        import numpy as np
        import onnxruntime as rt
        from kokoro_onnx import Kokoro

        self.np = np
        # kokoro_onnx only for tokenizer + voice style rows
        helper = Kokoro(model, voices)
        self.tokenizer = helper.tokenizer
        self.voice = helper.get_voice_style(VOICE)
        so = rt.SessionOptions()
        so.intra_op_num_threads = 4
        so.inter_op_num_threads = 1
        self.sess = rt.InferenceSession(
            model, sess_options=so, providers=["CPUExecutionProvider"]
        )
        self.tokens_input = (
            "input_ids"
            if "input_ids" in {i.name for i in self.sess.get_inputs()}
            else "tokens"
        )
        assert len(self.sess.get_outputs()) >= 2, "model needs pred_dur output"

    def _run(self, phonemes: str, speed: float):
        np = self.np
        toks = self.tokenizer.tokenize(phonemes)
        inputs = {
            self.tokens_input: np.array([[0, *toks, 0]], dtype=np.int64),
            "style": np.asarray(
                self.voice[min(len(toks), len(self.voice)) - 1],
                dtype=np.float32,
            ),
            "speed": np.array([speed], dtype=np.float32),
        }
        audio, pred_dur = self.sess.run(None, inputs)
        return np.asarray(audio).ravel(), np.asarray(pred_dur).ravel(), toks

    def single(self, entry: dict):
        """One entry alone (citation form). Returns (samples, sr)."""
        audio, _, _ = self._run(entry["phonemes"], entry["speed"])
        return audio, 24000

    def batch(self, entries: list[dict]):
        """List batch: entries joined as sentences, split by pred_dur.

        Returns list of (samples, sr) aligned with entries. Segment
        boundaries come from cumulative per-token durations
        (600 samples/frame at 24 kHz), padded 3 frames head /
        2 frames tail so attacks/releases are not clipped.
        """
        np = self.np
        speed = entries[0]["speed"]
        seq_parts: list[str] = []
        spans: list[tuple[int, int]] = []  # token span per entry (excl. BOS)
        pos = 0
        for entry in entries:
            ph = entry["phonemes"]
            seq_parts.append(ph)
            spans.append((pos, pos + len(ph)))
            pos += len(ph) + 2  # ". "
        seq = ". ".join(seq_parts) + "."
        audio, pred_dur, toks = self._run(seq, speed)
        # pred_dur includes BOS/EOS; token i of seq is pred_dur[i+1].
        # Tokenizer may drop unknown chars; spans are in phoneme chars,
        # which map 1:1 to tokens for our mapped phoneme set.
        assert len(pred_dur) == len(toks) + 2, (len(pred_dur), len(toks))
        cum = np.concatenate([[0], np.cumsum(pred_dur)])
        out = []
        for start_tok, end_tok in spans:
            f0 = max(0, int(cum[start_tok + 1]) - 3)
            f1 = int(cum[end_tok + 1]) + 2
            out.append((audio[f0 * 600 : f1 * 600], 24000))
        return out


def _is_special(entry: dict) -> bool:
    """Generated singly: variants, proper nouns, abbreviations."""
    if entry["variant"] > 0:
        return True
    text = entry["text"]
    return text[:1].isupper() or "." in text or "/" in text


def _save_entry(entry: dict, samples, sr: int, work: Path, source: str,
                error: str | None = None) -> dict:
    import numpy as np

    stem = f"{entry['kind']}-{entry['id']}-{entry['variant']}"
    trimmed, peak, rms = _trim_and_normalize(samples, sr)
    data = _encode_opus(trimmed, sr)
    opus_path = work / "opus" / f"{stem}.opus"
    meta_path = work / "meta" / f"{stem}.json"
    opus_path.parent.mkdir(parents=True, exist_ok=True)
    meta_path.parent.mkdir(parents=True, exist_ok=True)
    opus_path.write_bytes(data)
    meta = {
        **entry,
        "stem": stem,
        "source": source,
        "error": error,
        "durationMs": round(len(trimmed) / sr * 1000),
        "peak": round(peak, 4),
        "rms": round(rms, 4),
        "bytes": len(data),
        "sha256": hashlib.sha256(data).hexdigest(),
    }
    meta_path.write_text(json.dumps(meta, ensure_ascii=False), encoding="utf-8")
    return meta


def _load_meta(entry: dict, work: Path) -> dict | None:
    stem = f"{entry['kind']}-{entry['id']}-{entry['variant']}"
    meta_path = work / "meta" / f"{stem}.json"
    opus_path = work / "opus" / f"{stem}.opus"
    if meta_path.exists() and opus_path.exists():
        return json.loads(meta_path.read_text(encoding="utf-8"))
    return None


# ---------------- assembly ----------------


def assemble(metas: list[dict], work: Path, model_name: str) -> dict:
    ASSETS.mkdir(parents=True, exist_ok=True)
    for old in ASSETS.glob("shard-*.bin"):
        old.unlink()
    shards: list[dict] = []
    entries: list[list] = []
    buf = bytearray()
    shard_index = 0

    def flush():
        nonlocal buf, shard_index
        if not buf:
            return
        name = f"shard-{shard_index:02d}.bin"
        (ASSETS / name).write_bytes(bytes(buf))
        shards.append(
            {
                "file": name,
                "bytes": len(buf),
                "sha256": hashlib.sha256(bytes(buf)).hexdigest(),
            }
        )
        shard_index += 1
        buf = bytearray()

    for meta in metas:
        data = (work / "opus" / f"{meta['stem']}.opus").read_bytes()
        assert hashlib.sha256(data).hexdigest() == meta["sha256"]
        if len(buf) + len(data) > SHARD_TARGET_BYTES and buf:
            flush()
        offset = len(buf)
        buf += data
        # Tuple layout (client/src/word-audio-pack.ts mirrors this):
        # [key, kind, id, variant, shard, offset, length, durationMs,
        #  ipa, phonemes, source, sha256Prefix16]
        entries.append(
            [
                meta["key"], meta["kind"], meta["id"], meta["variant"],
                shard_index, offset, len(data), meta["durationMs"],
                meta["ipa"], meta["phonemes"], meta["source"],
                meta["sha256"][:16],
            ]
        )
    flush()
    total = sum(s["bytes"] for s in shards)
    manifest = {
        "id": PACK_ID,
        "version": PACK_VERSION,
        "name": "Kokoro af_heart 美音音频包",
        "accent": "en-US",
        "voice": VOICE,
        "model": model_name,
        "wordSpeed": WORD_SPEED,
        "chunkSpeed": CHUNK_SPEED,
        "format": "opus",
        "container": "ogg",
        "bitrateKbps": 24,
        "sampleRate": 24000,
        "totalBytes": total,
        "counts": {
            "words": sum(1 for m in metas if m["kind"] == "word" and m["variant"] == 0),
            "variants": sum(1 for m in metas if m["variant"] > 0),
            "chunks": sum(1 for m in metas if m["kind"] == "chunk"),
            "entries": len(metas),
        },
        "shards": shards,
        "entries": entries,
    }
    (ASSETS / "manifest.bin").write_text(
        json.dumps(manifest, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )
    # Static asset index so the client bundle holds only URL strings.
    lines = [
        "// Generated by scripts/generate-word-audio.py — do not edit by hand.",
        'import manifestUrl from "./assets/audio-us/manifest.bin";',
    ]
    for i, shard in enumerate(shards):
        lines.append(
            f'import shard{i}Url from "./assets/audio-us/{shard["file"]}";'
        )
    lines.append("")
    lines.append("export const WORD_AUDIO_MANIFEST_URL: string = manifestUrl;")
    lines.append(
        "export const WORD_AUDIO_SHARD_URLS: string[] = ["
        + ", ".join(f"shard{i}Url" for i in range(len(shards)))
        + "];"
    )
    lines.append("")
    (ROOT / "client" / "src" / "word-audio-assets.ts").write_text(
        "\n".join(lines), encoding="utf-8"
    )
    return manifest


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", required=True)
    ap.add_argument("--voices", required=True)
    ap.add_argument(
        "--official-model", default="",
        help="official weights file the generation graph was derived "
             "from by output exposure only; recorded in manifest/report",
    )
    ap.add_argument("--work", default="/tmp/kokoro-us-pack-work")
    ap.add_argument("--limit", type=int, default=0, help="smoke-test subset")
    args = ap.parse_args()
    work = Path(args.work)
    work.mkdir(parents=True, exist_ok=True)
    ds = load_dataset(work)
    entries = build_entries(ds)
    if args.limit:
        entries = entries[: args.limit]
    print(f"entries: {len(entries)}", flush=True)
    gen = Generator(args.model, args.voices)
    t0 = time.time()
    metas_by_key: dict[tuple, dict] = {}
    pending: list[dict] = []
    for entry in entries:
        meta = _load_meta(entry, work)
        if meta:
            metas_by_key[(entry["kind"], str(entry["id"]), entry["variant"])] = meta
        else:
            pending.append(entry)
    print(f"resumed {len(metas_by_key)}, pending {len(pending)}", flush=True)
    done = len(metas_by_key)
    total = len(entries)

    def record(meta: dict):
        nonlocal done
        metas_by_key[(meta["kind"], str(meta["id"]), meta["variant"])] = meta
        done += 1
        if done % 250 == 0 or done == total:
            rate = (done - (total - len(pending))) / max(1.0, time.time() - t0)
            eta = (total - done) / max(rate, 0.01) / 60
            print(f"{done}/{total} eta {eta:.0f} min", flush=True)

    def generate_single(entry: dict, source: str, error: str | None = None):
        try:
            samples, sr = gen.single(entry)
            trimmed, peak, _ = _trim_and_normalize(samples, sr)
            if not _duration_ok(entry, len(trimmed) / sr) or peak < 0.05:
                raise ValueError(
                    f"single audio out of range: {len(trimmed)/sr:.2f}s peak {peak:.3f}"
                )
            record(_save_entry(entry, samples, sr, work, source, error))
        except Exception as exc:
            # Last resort: text-fed single, registered as fallback.
            from kokoro_onnx import Kokoro

            helper = Kokoro(args.model, args.voices)
            text = re.sub(r"\.\.\.|…", "", entry["text"]).strip(" .!?")
            samples, sr = helper.create(
                text, voice=VOICE, speed=entry["speed"], lang="en-us"
            )
            record(
                _save_entry(
                    entry, samples, sr, work, "text-fallback",
                    f"{error or ''} {exc}"[:300],
                )
            )

    specials = [e for e in pending if _is_special(e)]
    regular = [e for e in pending if not _is_special(e)]
    print(f"singles {len(specials)}, batch entries {len(regular)}", flush=True)
    for entry in specials:
        generate_single(entry, "phoneme-single")
    # Batches grouped by kind+speed, <=480 phoneme tokens each.
    batches: list[list[dict]] = []
    for kind in ("word", "chunk"):
        group = [e for e in regular if e["kind"] == kind]
        batch: list[dict] = []
        tokens = 0
        for entry in group:
            need = len(entry["phonemes"]) + 2
            if batch and tokens + need > 480:
                batches.append(batch)
                batch, tokens = [], 0
            batch.append(entry)
            tokens += need
        if batch:
            batches.append(batch)
    print(f"batches {len(batches)}", flush=True)
    for batch in batches:
        try:
            segments = gen.batch(batch)
        except Exception as exc:
            for entry in batch:
                generate_single(entry, "phoneme-single", f"batch failed: {exc}"[:300])
            continue
        for entry, (samples, sr) in zip(batch, segments):
            trimmed, peak, _ = _trim_and_normalize(samples, sr)
            if not _duration_ok(entry, len(trimmed) / sr) or peak < 0.05:
                generate_single(
                    entry, "phoneme-single",
                    f"batch segment out of range: {len(trimmed)/sr:.2f}s peak {peak:.3f}",
                )
            else:
                record(_save_entry(entry, samples, sr, work, "phoneme-batch"))
    metas = list(metas_by_key.values())
    order = {(e["kind"], str(e["id"]), e["variant"]): n for n, e in enumerate(entries)}
    metas.sort(key=lambda m: order[(m["kind"], str(m["id"]), m["variant"])])
    official = Path(args.official_model) if args.official_model else Path(args.model)
    manifest = assemble(metas, work, official.name)
    fallbacks = [m for m in metas if m["source"] == "text-fallback"]
    report = {
        "packId": PACK_ID,
        "version": PACK_VERSION,
        "model": official.name,
        "modelSha256": hashlib.sha256(official.read_bytes()).hexdigest(),
        "generationGraph": Path(args.model).name,
        "generationGraphNote": (
            "official fp16 graph with existing /encoder/Round_output_0 "
            "(pred_dur) exposed as second output; initializer hash "
            "identical to official file, audio bit-identical on probe; "
            "no quantisation/distillation"
        ),
        "voice": VOICE,
        "counts": manifest["counts"],
        "totalBytes": manifest["totalBytes"],
        "shards": len(manifest["shards"]),
        "phonemeFed": len(metas) - len(fallbacks),
        "batchGenerated": sum(1 for m in metas if m["source"] == "phoneme-batch"),
        "singleGenerated": sum(1 for m in metas if m["source"] == "phoneme-single"),
        "phonemeRate": round((len(metas) - len(fallbacks)) / len(metas), 4),
        "fallbacks": [
            {"kind": m["kind"], "id": m["id"], "text": m["text"],
             "variant": m["variant"], "ipa": m["ipa"], "error": m["error"]}
            for m in fallbacks
        ],
        "durationMs": {
            "wordMin": min((m["durationMs"] for m in metas if m["kind"] == "word"), default=0),
            "wordMax": max((m["durationMs"] for m in metas if m["kind"] == "word"), default=0),
            "chunkMin": min((m["durationMs"] for m in metas if m["kind"] == "chunk"), default=0),
            "chunkMax": max((m["durationMs"] for m in metas if m["kind"] == "chunk"), default=0),
        },
        "peakRange": [min(m["peak"] for m in metas), max(m["peak"] for m in metas)],
        "rmsRange": [min(m["rms"] for m in metas), max(m["rms"] for m in metas)],
        "generationSeconds": round(time.time() - t0, 1),
    }
    REPORT.write_text(
        json.dumps(report, ensure_ascii=False, indent=1), encoding="utf-8"
    )
    print(json.dumps(report, ensure_ascii=False, indent=1)[:2000])
    return 0


if __name__ == "__main__":
    sys.exit(main())
