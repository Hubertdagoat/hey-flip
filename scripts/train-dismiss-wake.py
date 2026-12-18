#!/usr/bin/env python3
"""Train openWakeWord-style stop and done classifiers.

The feature front-end is the public openWakeWord mel and embedding models.
Each clip is scored the same way Flip does: 16 kHz float audio in the int16
range, 1280-sample frames, 480 samples of mel context, mel scaled by x/10+2,
then the last 16 embeddings of size 96.

Positives are espeak-ng reads of the single word, across voices, speeds,
and pitches, with noise and a short synthetic room. Negatives are similar
words, short sentences, noise, Kokoro answer clips, keyboard and mouse
clicks, breathing, near-silence, and the same Kokoro turned down to a
headphone-bleed level.
"""

from __future__ import annotations

import json
import random
import subprocess
import wave
from pathlib import Path

import numpy as np
import onnx
import onnxruntime as ort
from onnx import TensorProto, helper, numpy_helper

ROOT = Path(__file__).resolve().parents[1]
CACHE = Path("/tmp/oww")
OUT = ROOT / "assets" / "wakeword"
RATE = 16000
FRAME = 1280
MEL_CONTEXT = 480
MEL_BINS = 32
MEL_WINDOW = 76
EMBED_DIM = 96
EMBED_COUNT = 16
WARMUP = 5

VOICES = [
    "en-us",
    "en-gb",
    "en-gb-scotland",
    "en-gb-x-rp",
    "en-029",
    "en-us+m1",
    "en-us+m3",
    "en-us+f1",
    "en-us+f3",
    "en-gb+f2",
    "en-gb+m2",
]
SPEEDS = [110, 140, 165, 190]
PITCHES = [28, 48, 68, 92]
NEGATIVES = [
    "top", "tip", "stuff", "step", "stahp", "shop", "up", "pop", "stock",
    "dun", "don", "one", "fun", "gone", "sun", "ton", "down", "stone",
    "stun", "don't", "dock", "dog", "the", "a", "hey", "flip", "wait",
    "no", "yes", "okay", "thanks", "what",
]
SENTENCES = [
    "There are about seven hundred stores in Texas right now.",
    "San Antonio has the most of them today.",
    "The chart shows a green spike around noon.",
    "I can check that screen for you.",
    "The count moves when a store opens or closes.",
    "Houston is next, then Dallas.",
    "Stop by the store on the way home.",
    "I am done with the report after lunch.",
]


def ffmpeg_s16(path: Path) -> np.ndarray:
    raw = subprocess.check_output(
        ["ffmpeg", "-v", "error", "-i", str(path), "-ac", "1", "-ar", str(RATE), "-f", "s16le", "-"],
    )
    return np.frombuffer(raw, np.int16).astype(np.float32)


def speak(text: str, voice: str, speed: int, pitch: int) -> np.ndarray:
    wav = Path("/tmp/oww-speak.wav")
    subprocess.check_call(
        ["espeak-ng", "-v", voice, "-s", str(speed), "-p", str(pitch), "-w", str(wav), text],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    return ffmpeg_s16(wav)


def mix_noise(audio: np.ndarray, snr_db: float) -> np.ndarray:
    power = float(np.mean(audio * audio)) + 1e-6
    noise = np.random.randn(audio.shape[0]).astype(np.float32)
    noise *= np.sqrt(power) / (np.sqrt(float(np.mean(noise * noise)) + 1e-6) * (10 ** (snr_db / 20)))
    return np.clip(audio + noise, -32768, 32767)


def room(audio: np.ndarray) -> np.ndarray:
    out = audio.copy()
    for delay, gain in ((180, 0.28), (420, 0.16), (860, 0.07)):
        if delay < out.shape[0]:
            out[delay:] += gain * audio[:-delay]
    peak = float(np.max(np.abs(out))) + 1e-6
    if peak > 30000:
        out *= 30000 / peak
    return out


def place(word: np.ndarray, seconds: float = 1.8) -> np.ndarray:
    total = int(RATE * seconds)
    buf = np.zeros(total, np.float32)
    tail = random.randint(400, 2800)
    start = max(0, total - word.shape[0] - tail)
    end = min(total, start + word.shape[0])
    buf[start:end] = word[: end - start]
    if random.random() < 0.7:
        buf = mix_noise(buf, random.choice((8, 12, 18, 24)))
    if random.random() < 0.55:
        buf = room(buf)
    return buf


class Frontend:
    def __init__(self, mel_path: Path, embed_path: Path):
        self.mel = ort.InferenceSession(str(mel_path), providers=["CPUExecutionProvider"])
        self.embed = ort.InferenceSession(str(embed_path), providers=["CPUExecutionProvider"])
        self.mel_in = self.mel.get_inputs()[0].name
        self.mel_out = self.mel.get_outputs()[0].name
        self.embed_in = self.embed.get_inputs()[0].name
        self.embed_out = self.embed.get_outputs()[0].name

    def windows(self, audio: np.ndarray) -> list[np.ndarray]:
        context = np.zeros(0, np.float32)
        mels = [np.ones(MEL_BINS, np.float32) for _ in range(MEL_WINDOW)]
        embeds: list[np.ndarray] = []
        windows = []
        offset = 0
        frames = 0
        while offset + FRAME <= audio.shape[0]:
            frame = audio[offset:offset + FRAME]
            offset += FRAME
            audio_in = frame if context.size == 0 else np.concatenate([context, frame])
            keep = min(MEL_CONTEXT, audio_in.shape[0])
            context = audio_in[-keep:]
            raw = self.mel.run([self.mel_out], {self.mel_in: audio_in.reshape(1, -1)})[0]
            flat = np.asarray(raw, np.float32).reshape(-1)
            if flat.size % MEL_BINS:
                continue
            rows = (flat / 10 + 2).reshape(-1, MEL_BINS)
            mels.extend(rows)
            if len(mels) > 970:
                mels = mels[-970:]
            window = np.stack(mels[-MEL_WINDOW:]).astype(np.float32)
            emb = self.embed.run(
                [self.embed_out],
                {self.embed_in: window.reshape(1, MEL_WINDOW, MEL_BINS, 1)},
            )[0]
            vec = np.asarray(emb, np.float32).reshape(-1)[-EMBED_DIM:]
            embeds.append(vec)
            frames += 1
            if frames <= WARMUP or len(embeds) < EMBED_COUNT:
                continue
            windows.append(np.stack(embeds[-EMBED_COUNT:]).astype(np.float32))
        return windows


def varied_word(word: str, count: int) -> list[np.ndarray]:
    clips = []
    for _ in range(count):
        voice = random.choice(VOICES)
        try:
            spoken = speak(word, voice, random.choice(SPEEDS), random.choice(PITCHES))
        except subprocess.CalledProcessError:
            spoken = speak(word, "en-us", random.choice(SPEEDS), random.choice(PITCHES))
        if spoken.size < 800:
            continue
        clips.append(place(spoken))
    return clips


def load_kokoro_wavs(directory: Path) -> list[np.ndarray]:
    if not directory.exists():
        return []
    clips = []
    for path in sorted(directory.glob("*.wav")):
        clips.append(ffmpeg_s16(path))
    return clips


def collect(frontend: Frontend, clips: list[np.ndarray], positive: bool) -> np.ndarray:
    rows = []
    for clip in clips:
        windows = frontend.windows(clip)
        if not windows:
            continue
        # The word sits at the end of the clip, so the last windows are the ones
        # that should fire. Negatives keep the same tail so the model cannot
        # cheat on silence position.
        chosen = windows[-3:]
        rows.extend(chosen)
    if not rows:
        raise RuntimeError("no embedding windows")
    data = np.stack(rows).astype(np.float32)
    labels = np.ones(data.shape[0], np.float32) if positive else np.zeros(data.shape[0], np.float32)
    return data, labels


def train_mlp(x: np.ndarray, y: np.ndarray, steps: int = 700, sample_weight: np.ndarray | None = None) -> dict[str, np.ndarray]:
    rng = np.random.default_rng(7)
    flat = x.reshape(x.shape[0], -1)
    mean = flat.mean(axis=0, keepdims=True)
    std = flat.std(axis=0, keepdims=True) + 1e-4
    norm = (flat - mean) / std
    n, dim = norm.shape
    hidden = 128
    w1 = (rng.standard_normal((dim, hidden)) * np.sqrt(2 / dim)).astype(np.float32)
    b1 = np.zeros(hidden, np.float32)
    w2 = (rng.standard_normal((hidden, hidden)) * np.sqrt(2 / hidden)).astype(np.float32)
    b2 = np.zeros(hidden, np.float32)
    w3 = (rng.standard_normal((hidden, 1)) * np.sqrt(2 / hidden)).astype(np.float32)
    b3 = np.zeros(1, np.float32)
    pos = max(1, int(y.sum()))
    extra = np.ones(n, np.float32) if sample_weight is None else sample_weight.astype(np.float32)
    weight = (np.where(y > 0.5, (n - pos) / pos, 1.0) * extra).astype(np.float32)
    lr = 0.04
    idx = np.arange(n)
    for step in range(steps):
        rng.shuffle(idx)
        batch = idx[:256]
        xb = norm[batch]
        yb = y[batch][:, None]
        wb = weight[batch][:, None]
        h1 = np.maximum(0, xb @ w1 + b1)
        h2 = np.maximum(0, h1 @ w2 + b2)
        logit = h2 @ w3 + b3
        pred = 1 / (1 + np.exp(-np.clip(logit, -30, 30)))
        grad = (pred - yb) * wb / max(1, batch.size)
        dw3 = h2.T @ grad
        db3 = grad.sum(axis=0)
        dh2 = grad @ w3.T
        dh2 *= h2 > 0
        dw2 = h1.T @ dh2
        db2 = dh2.sum(axis=0)
        dh1 = dh2 @ w2.T
        dh1 *= h1 > 0
        dw1 = xb.T @ dh1
        db1 = dh1.sum(axis=0)
        w3 -= lr * dw3.astype(np.float32)
        b3 -= lr * db3.astype(np.float32)
        w2 -= lr * dw2.astype(np.float32)
        b2 -= lr * db2.astype(np.float32)
        w1 -= lr * dw1.astype(np.float32)
        b1 -= lr * db1.astype(np.float32)
        if step in (250, 450):
            lr *= 0.5
    return {"mean": mean.astype(np.float32), "std": std.astype(np.float32), "w1": w1, "b1": b1, "w2": w2, "b2": b2, "w3": w3, "b3": b3}


def predict(weights: dict[str, np.ndarray], x: np.ndarray) -> np.ndarray:
    flat = x.reshape(x.shape[0], -1)
    norm = (flat - weights["mean"]) / weights["std"]
    h1 = np.maximum(0, norm @ weights["w1"] + weights["b1"])
    h2 = np.maximum(0, h1 @ weights["w2"] + weights["b2"])
    logit = h2 @ weights["w3"] + weights["b3"]
    return (1 / (1 + np.exp(-np.clip(logit, -30, 30)))).reshape(-1)


def export_onnx(weights: dict[str, np.ndarray], path: Path) -> None:
    # Fold the input normalization into the first layer so the runtime feeds raw embeddings.
    scale = (1 / weights["std"]).reshape(-1)
    w1 = (weights["w1"] * scale[:, None]).astype(np.float32)
    b1 = (weights["b1"] - (weights["mean"].reshape(-1) * scale) @ weights["w1"]).astype(np.float32)
    nodes = []
    inits = []

    def init(name, array):
        inits.append(numpy_helper.from_array(np.ascontiguousarray(array), name))

    init("w1", w1)
    init("b1", b1)
    init("w2", weights["w2"])
    init("b2", weights["b2"])
    init("w3", weights["w3"])
    init("b3", weights["b3"])
    nodes.append(helper.make_node("Flatten", ["onnx::Flatten_0"], ["flat"], axis=1))
    nodes.append(helper.make_node("Gemm", ["flat", "w1", "b1"], ["h1"]))
    nodes.append(helper.make_node("Relu", ["h1"], ["h1r"]))
    nodes.append(helper.make_node("Gemm", ["h1r", "w2", "b2"], ["h2"]))
    nodes.append(helper.make_node("Relu", ["h2"], ["h2r"]))
    nodes.append(helper.make_node("Gemm", ["h2r", "w3", "b3"], ["logit"]))
    nodes.append(helper.make_node("Sigmoid", ["logit"], ["39"]))
    graph = helper.make_graph(
        nodes,
        "dismiss",
        [helper.make_tensor_value_info("onnx::Flatten_0", TensorProto.FLOAT, [1, EMBED_COUNT, EMBED_DIM])],
        [helper.make_tensor_value_info("39", TensorProto.FLOAT, [1, 1])],
        inits,
    )
    model = helper.make_model(graph, opset_imports=[helper.make_opsetid("", 13)])
    model.ir_version = 7
    onnx.checker.check_model(model)
    path.parent.mkdir(parents=True, exist_ok=True)
    onnx.save(model, path)


def hit_rate(frontend: Frontend, weights: dict[str, np.ndarray], clips: list[np.ndarray], threshold: float, patience: int) -> float:
    if not clips:
        return 0.0
    hits = 0
    for clip in clips:
        streak = 0
        fired = False
        for window in frontend.windows(clip):
            score = float(predict(weights, window[None])[0])
            streak = streak + 1 if score >= threshold else 0
            if streak >= patience:
                fired = True
                break
        hits += int(fired)
    return hits / len(clips)


def choose_threshold(frontend, weights, positives, hard_neg, speech_neg) -> dict:
    best = None
    rows = []
    for threshold in (0.5, 0.7, 0.8, 0.9, 0.95, 0.97):
        tp = hit_rate(frontend, weights, positives, threshold, 2)
        fp_hard = hit_rate(frontend, weights, hard_neg, threshold, 2)
        fp_speech = hit_rate(frontend, weights, speech_neg, threshold, 2) if speech_neg else 0.0
        row = {"threshold": threshold, "tp": tp, "fpHard": fp_hard, "fpSpeech": fp_speech}
        rows.append(row)
        ok = tp >= 0.8 and fp_hard <= 0.05 and fp_speech <= 0.05
        if ok and (best is None or threshold > best["threshold"]):
            best = row
    if best is None:
        best = min(rows, key=lambda row: (row["fpHard"] + row["fpSpeech"], -row["tp"]))
    return {"chosen": best, "curve": rows}


STOP_HEARD = {"stop", "stopped", "stops", "start", "stahp"}
DONE_HEARD = {"done", "dun", "don"}
# Isolated "start" on the stop tape is Whisper's usual mishear of this speaker.


def load_wav(path: Path) -> np.ndarray:
    return ffmpeg_s16(path)


def vad_segments(audio: np.ndarray, thresh_db: float = -58, min_ms: int = 80, pad_ms: int = 120, merge_ms: int = 220):
    hop, win = 160, 320
    count = 1 + max(0, (len(audio) - win) // hop)
    db = np.empty(count)
    for index in range(count):
        chunk = audio[index * hop:index * hop + win]
        db[index] = 20 * np.log10(np.sqrt(np.mean(chunk * chunk) + 1e-8) / 32768 + 1e-8)
    spans = []
    start = None
    for index, voiced in enumerate(db > thresh_db):
        if voiced and start is None:
            start = index
        elif not voiced and start is not None:
            spans.append((start, index))
            start = None
    if start is not None:
        spans.append((start, len(db)))
    merged = []
    for begin, end in spans:
        if merged and (begin - merged[-1][1]) * hop / RATE * 1000 < merge_ms:
            merged[-1] = (merged[-1][0], end)
        else:
            merged.append((begin, end))
    pad = int(pad_ms * RATE / 1000)
    cuts = []
    for begin, end in merged:
        sample_start = max(0, begin * hop - pad)
        sample_end = min(len(audio), end * hop + win + pad)
        if (sample_end - sample_start) / RATE * 1000 < min_ms:
            continue
        cuts.append((sample_start, sample_end))
    return cuts


def whisper_words(audio: np.ndarray) -> list[str]:
    from faster_whisper import WhisperModel
    if not hasattr(whisper_words, "model"):
        whisper_words.model = WhisperModel("small.en", device="cpu", compute_type="int8")
    segments, _info = whisper_words.model.transcribe(
        audio / 32768.0,
        word_timestamps=True,
        language="en",
        vad_filter=False,
        initial_prompt="stop. done.",
        condition_on_previous_text=False,
    )
    words = []
    for segment in segments:
        for word in segment.words or []:
            token = (word.word or "").strip().lower().strip(".,!?")
            if token:
                words.append(token)
    return words


def keyword_clips(audio: np.ndarray, word: str) -> list[np.ndarray]:
    allowed = STOP_HEARD if word == "stop" else DONE_HEARD
    kept = []
    for start, end in vad_segments(audio):
        clip = audio[start:end]
        heard = whisper_words(clip)
        if heard and all(token in allowed or token in {"uh", "um", "a"} for token in heard) and any(token in allowed for token in heard):
            kept.append(clip)
    return kept


def speed_change(audio: np.ndarray, factor: float) -> np.ndarray:
    positions = np.arange(0, len(audio), factor)
    return np.interp(positions, np.arange(len(audio)), audio).astype(np.float32)


def pitch_shift(audio: np.ndarray, semitones: float) -> np.ndarray:
    factor = 2 ** (semitones / 12)
    stretched = speed_change(audio, factor)
    index = np.linspace(0, max(1, len(stretched) - 1), len(audio))
    return np.interp(index, np.arange(len(stretched)), stretched).astype(np.float32)


def augment_real(clip: np.ndarray, beds: list[np.ndarray]) -> list[np.ndarray]:
    """Heavy copies of one real keyword. The keyword stays the foreground."""
    versions = [clip, speed_change(clip, 0.88), speed_change(clip, 1.14)]
    versions.append(pitch_shift(clip, -2))
    versions.append(pitch_shift(clip, 2))
    versions.append(np.clip(clip * 0.55, -32768, 32767))
    versions.append(np.clip(clip * 1.7, -32768, 32767))
    versions.append(mix_noise(clip, 10))
    versions.append(room(clip))
    if beds:
        bed = beds[random.randrange(len(beds))]
        span = bed if len(bed) >= len(clip) else np.pad(bed, (0, len(clip) - len(bed)))
        span = span[:len(clip)]
        peak = float(np.max(np.abs(clip))) + 1e-6
        bed_peak = float(np.max(np.abs(span))) + 1e-6
        quiet_bed = span * (peak / bed_peak) * 0.18
        versions.append(np.clip(clip + quiet_bed, -32768, 32767))
        loud_bed = span * (peak / bed_peak) * 0.9
        versions.append(np.clip(clip * 0.4 + loud_bed, -32768, 32767))
    return [place(version) for version in versions]


def speech_windows(audio: np.ndarray, skip: list[tuple[float, float]], seconds: float = 1.6, hop: float = 0.8) -> list[np.ndarray]:
    usable = np.ones(len(audio), dtype=bool)
    for start, end in skip:
        usable[int(start * RATE):int(end * RATE)] = False
    windows = []
    size = int(seconds * RATE)
    step = int(hop * RATE)
    for offset in range(0, max(1, len(audio) - size), step):
        chunk = audio[offset:offset + size]
        if usable[offset:offset + size].mean() < 0.85:
            continue
        if np.sqrt(np.mean(chunk * chunk)) / 32768 < 0.0025:
            continue
        windows.append(chunk.astype(np.float32))
    return windows


def score_onnx(session, window: np.ndarray) -> float:
    name = session.get_inputs()[0].name
    value = session.run(None, {name: window.reshape(1, EMBED_COUNT, EMBED_DIM).astype(np.float32)})[0]
    return float(np.asarray(value).reshape(-1)[0])


def clip_hit(frontend: Frontend, session, clip: np.ndarray, threshold: float, patience: int) -> bool:
    streak = 0
    for window in frontend.windows(clip):
        streak = streak + 1 if score_onnx(session, window) >= threshold else 0
        if streak >= patience:
            return True
    return False


def rate(frontend, session, clips, threshold, patience) -> float:
    if not clips:
        return 0.0
    return sum(clip_hit(frontend, session, clip, threshold, patience) for clip in clips) / len(clips)


def one_pole(noise: np.ndarray, keep: float) -> np.ndarray:
    out = np.empty_like(noise)
    acc = 0.0
    for index, value in enumerate(noise):
        acc = keep * acc + (1 - keep) * float(value)
        out[index] = acc
    return out


def scatter_impulses(bed: np.ndarray, kind: str, count: int) -> None:
    """Add clicks or breaths in place. Levels stay in the int16 range."""
    limit = bed.shape[0]
    for _ in range(count):
        if kind == "breath":
            dur = random.randint(int(0.28 * RATE), int(0.7 * RATE))
            amp = random.uniform(350, 1600)
        elif kind == "laptop":
            dur = random.randint(48, 140)
            amp = random.uniform(1200, 6500)
        elif kind == "mouse":
            dur = random.randint(36, 120)
            amp = random.uniform(1800, 8000)
        else:
            dur = random.randint(70, 260)
            amp = random.uniform(3500, 16000)
        at = random.randint(0, max(1, limit - dur - 1))
        env = np.exp(-np.arange(dur, dtype=np.float32) / (18 if kind != "breath" else dur / 3))
        noise = np.random.randn(dur).astype(np.float32)
        if kind == "breath":
            noise = one_pole(noise, 0.92)
        burst = env * noise * amp
        if kind == "mech":
            tone = np.sin(2 * np.pi * random.uniform(140, 260) * np.arange(dur) / RATE).astype(np.float32)
            burst = burst + tone * env * amp * 0.35
        end = min(limit, at + dur)
        bed[at:end] += burst[: end - at]


def fill_kokoro(clips: list[np.ndarray], seconds: float, faint: bool) -> np.ndarray:
    target = int(RATE * seconds)
    if not clips:
        return (np.random.randn(target).astype(np.float32) * 70)
    pieces = []
    filled = 0
    index = 0
    while filled < target:
        audio = clips[index % len(clips)].astype(np.float32) * (random.uniform(0.012, 0.045) if faint else random.uniform(0.4, 0.85))
        index += 1
        if random.random() < 0.85:
            audio = room(audio)
        audio = mix_noise(audio, random.choice((8, 12, 18, 24)))
        gap = np.random.randn(int(RATE * random.uniform(0.2, 0.55))).astype(np.float32) * 50
        piece = np.concatenate([audio, gap])
        pieces.append(piece)
        filled += piece.shape[0]
    return np.concatenate(pieces)[:target]


def scatter_nonspeech(bed: np.ndarray) -> None:
    """Yawns, sighs, coughs, throat clears, and ahem. Not a two-word phrase."""
    limit = bed.shape[0]
    for _ in range(18):
        dur = random.randint(int(0.55 * RATE), int(1.4 * RATE))
        at = random.randint(0, max(1, limit - dur - 1))
        amp = random.uniform(400, 2200)
        noise = one_pole(np.random.randn(dur).astype(np.float32), 0.97)
        tone = np.sin(2 * np.pi * random.uniform(70, 140) * np.arange(dur) / RATE).astype(np.float32)
        env = np.sin(np.linspace(0, np.pi, dur, dtype=np.float32)) ** 1.4
        bed[at:at + dur] += (noise * 0.35 + tone) * env * amp
    for _ in range(18):
        dur = random.randint(int(0.35 * RATE), int(0.9 * RATE))
        at = random.randint(0, max(1, limit - dur - 1))
        amp = random.uniform(300, 1400)
        noise = one_pole(np.random.randn(dur).astype(np.float32), 0.94)
        env = np.linspace(1, 0.05, dur, dtype=np.float32)
        bed[at:at + dur] += noise * env * amp
    for _ in range(24):
        bursts = random.randint(1, 3)
        at = random.randint(0, max(1, limit - int(0.4 * RATE)))
        for burst in range(bursts):
            dur = random.randint(int(0.04 * RATE), int(0.09 * RATE))
            amp = random.uniform(1800, 7000)
            noise = np.random.randn(dur).astype(np.float32)
            env = np.exp(-np.arange(dur, dtype=np.float32) / 30)
            start = at + burst * random.randint(int(0.08 * RATE), int(0.16 * RATE))
            end = min(limit, start + dur)
            if end > start:
                bed[start:end] += noise[: end - start] * env[: end - start] * amp


def hard_negative_bed(clips: list[np.ndarray]) -> np.ndarray:
    """Clicks, breath, yawns, sighs, coughs, ahem, quiet noise, and Kokoro."""
    keys = np.random.randn(int(RATE * 120)).astype(np.float32) * 70
    scatter_impulses(keys, "mech", 260)
    scatter_impulses(keys, "laptop", 220)
    mouse = np.random.randn(int(RATE * 60)).astype(np.float32) * 50
    scatter_impulses(mouse, "mouse", 80)
    breath = np.random.randn(int(RATE * 90)).astype(np.float32) * 40
    scatter_impulses(breath, "breath", 36)
    silence = np.random.randn(int(RATE * 90)).astype(np.float32) * 35
    nonspeech = np.random.randn(int(RATE * 120)).astype(np.float32) * 40
    scatter_nonspeech(nonspeech)
    faint = fill_kokoro(clips, 300, True)
    played = fill_kokoro(clips, 300, False)
    return np.clip(np.concatenate([keys, mouse, breath, silence, nonspeech, faint, played]), -32768, 32767)


def count_fires(session, windows: list[np.ndarray], threshold: float, patience: int) -> int:
    streak = 0
    fires = 0
    for window in windows:
        streak = streak + 1 if score_onnx(session, window) >= threshold else 0
        if streak >= patience:
            fires += 1
            streak = 0
    return fires


def stream_triggers(frontend, session, audio: np.ndarray, skip: list[tuple[float, float]], threshold: float, patience: int) -> float:
    heard = audio.copy()
    for start, end in skip:
        heard[int(start * RATE):int(end * RATE)] = 0
    streak = 0
    fires = 0
    for window in frontend.windows(heard):
        streak = streak + 1 if score_onnx(session, window) >= threshold else 0
        if streak >= patience:
            fires += 1
            streak = 0
    minutes = max(1e-6, len(audio) / RATE / 60)
    return fires / minutes


def triggers_per_minute(frontend, session, windows, threshold, patience, hop_s=0.8) -> float:
    if not windows:
        return 0.0
    fires = sum(clip_hit(frontend, session, clip, threshold, patience) for clip in windows)
    minutes = max(1e-6, len(windows) * hop_s / 60)
    return fires / minutes


def split_real(clips: list[np.ndarray]) -> tuple[list[np.ndarray], list[np.ndarray]]:
    """Keep about a quarter, spread through the take, for evaluation."""
    hold = [clip for index, clip in enumerate(clips) if index % 4 == 3]
    train = [clip for index, clip in enumerate(clips) if index % 4 != 3]
    return train, hold


def load_real(folder: Path) -> dict:
    files = {path.stem: load_wav(path) for path in sorted(folder.glob("*.wav"))}
    if not files:
        files = {path.stem: load_wav(path) for path in sorted(folder.glob("*.m4a"))}
    stop_name = next(name for name in files if name.startswith("stop-x"))
    done_name = next(name for name in files if name.startswith("done-x"))
    stop_clips = keyword_clips(files[stop_name], "stop")
    done_clips = keyword_clips(files[done_name], "done")
    tails = {
        "stop": files["talking-then-stop"][int(30.20 * RATE):int(31.10 * RATE)],
        "done": files["talking-then-done"][int(31.30 * RATE):int(32.10 * RATE)],
    }
    speech = []
    speech.extend(speech_windows(files["talking-then-stop"], [(29.85, 31.15)]))
    speech.extend(speech_windows(files["talking-then-done"], [(31.20, 32.15)]))
    talking = np.concatenate([files["talking-then-stop"], files["talking-then-done"]])
    stop_seconds = len(files["talking-then-stop"]) / RATE
    return {
        "stop": stop_clips,
        "done": done_clips,
        "tails": tails,
        "speech": speech,
        "talking": talking,
        "talkSkip": [(29.85, 31.15), (stop_seconds + 31.20, stop_seconds + 32.15)],
    }


def main() -> None:
    import argparse
    parser = argparse.ArgumentParser(description="Train stop and done openWakeWord heads.")
    parser.add_argument("--recordings", type=Path, help="Folder of real stop/done/talking recordings.")
    parser.add_argument("--out", type=Path, default=OUT)
    parser.add_argument("--previous", type=Path, help="Folder of the models being replaced, for the comparison.")
    parser.add_argument("--report", type=Path, default=Path("/tmp/oww/dismiss-train-report.json"))
    args = parser.parse_args()
    random.seed(19)
    np.random.seed(19)
    frontend = Frontend(CACHE / "melspectrogram.onnx", CACHE / "embedding_model.onnx")
    kokoro = load_kokoro_wavs(CACHE / "kokoro")
    long_kokoro = load_kokoro_wavs(CACHE / "kokoro-long")
    bed_source = long_kokoro or kokoro
    bed = hard_negative_bed(bed_source)
    bed_minutes = len(bed) / RATE / 60
    print(f"hard-negative bed {bed_minutes:.2f} min from {len(bed_source)} kokoro clips")
    bed_windows = frontend.windows(bed)
    print(f"hard-negative windows {len(bed_windows)}")
    real = load_real(args.recordings) if args.recordings else None
    if real:
        print(f"usable real stop clips: {len(real['stop'])}")
        print(f"usable real done clips: {len(real['done'])}")
        print(f"talking speech windows: {len(real['speech'])}")
    report = {"kokoroClips": len(bed_source), "bedMinutes": round(bed_minutes, 2), "words": {}}
    written = {}
    for word in ("stop", "done"):
        synthetic = varied_word(word, 140)
        train_synth = synthetic[24:]
        real_train, real_hold = split_real(real[word]) if real else ([], [])
        if real:
            real_hold = real_hold + [real["tails"][word]]
        negatives = []
        for other in NEGATIVES:
            if other == word:
                continue
            close = other in {"top", "tip", "step", "stuff", "dun", "don", "one", "fun", "gone", "down"}
            negatives.extend(varied_word(other, 14 if close else 8))
        for sentence in SENTENCES:
            if word in sentence.lower():
                continue
            negatives.extend(varied_word(sentence, 3))
        for _ in range(30):
            noise = np.random.randn(int(RATE * 1.8)).astype(np.float32)
            noise *= random.uniform(400, 4000)
            negatives.append(noise)
        negatives.extend(place(clip) for clip in kokoro)
        random.shuffle(negatives)
        eval_neg = negatives[:60]
        train_neg = negatives[60:]
        speech = real["speech"] if real else []
        speech_train = speech[::2]
        speech_eval = speech[1::2]
        train_neg = train_neg + speech_train * 4
        real_views = []
        for clip in real_train:
            real_views.extend(augment_real(clip, kokoro))
        x_pos, y_pos = collect(frontend, train_synth + real_views, True)
        real_windows = 0
        if real_views:
            real_only, _labels = collect(frontend, real_views, True)
            real_windows = len(real_only)
        x_neg, y_neg = collect(frontend, train_neg, False)
        if bed_windows:
            take = bed_windows[::4]
            x_neg = np.concatenate([x_neg, np.stack(take).astype(np.float32)])
            y_neg = np.concatenate([y_neg, np.zeros(len(take), np.float32)])
        if real:
            muted = real["talking"].copy()
            for start, end in real["talkSkip"]:
                muted[int(start * RATE):int(end * RATE)] = 0
            talk_rows = frontend.windows(muted)[::2]
            if talk_rows:
                x_neg = np.concatenate([x_neg, np.stack(talk_rows).astype(np.float32)])
                y_neg = np.concatenate([y_neg, np.zeros(len(talk_rows), np.float32)])
        x = np.concatenate([x_pos, x_neg])
        y = np.concatenate([y_pos, y_neg])
        sample_weight = np.ones(len(y), np.float32)
        if real_windows:
            synth_windows = len(y_pos) - real_windows
            sample_weight[:synth_windows] = 1
            sample_weight[synth_windows:len(y_pos)] = 6
        weights = train_mlp(x, y, steps=900, sample_weight=sample_weight)
        path = args.out / f"{word}.onnx"
        export_onnx(weights, path)
        written[word] = path
        report["words"][word] = {
            "bytes": path.stat().st_size,
            "realTrain": len(real_train),
            "realHold": len(real_hold),
            "syntheticTrain": len(train_synth),
        }
        print(word, "bytes", path.stat().st_size, "real train/hold", len(real_train), len(real_hold))
    if real and args.previous:
        comparison = {}
        for label, folder in (("previous", args.previous), ("new", args.out)):
            comparison[label] = {}
            for word in ("stop", "done"):
                session = ort.InferenceSession(str(folder / f"{word}.onnx"), providers=["CPUExecutionProvider"])
                _train, hold = split_real(real[word])
                hold = [place(clip, 1.6) for clip in hold] + [place(real["tails"][word], 1.6)]
                speech_eval = real["speech"][1::2]
                similar = [place(speak(other, "en-us", 150, 50)) for other in NEGATIVES if other != word][:16]
                kokoro_eval = [place(clip) for clip in kokoro]
                row = {}
                for threshold in (0.9, 0.95):
                    fires = count_fires(session, bed_windows, threshold, 2)
                    row[str(threshold)] = {
                        "realTp": rate(frontend, session, hold, threshold, 2),
                        "speechFpPerMin": stream_triggers(
                            frontend, session, real["talking"], real["talkSkip"], threshold, 2,
                        ),
                        "speechSeconds": round(len(real["talking"]) / RATE, 1),
                        "similarFp": rate(frontend, session, similar, threshold, 2),
                        "kokoroFp": rate(frontend, session, kokoro_eval, threshold, 2),
                        "bedMinutes": round(bed_minutes, 2),
                        "bedFires": fires,
                        "bedFpPerMin": fires / max(bed_minutes, 1e-6),
                        "realHoldCount": len(hold),
                    }
                comparison[label][word] = row
                print(label, word, row["0.9"])
        report["comparison"] = comparison
    args.report.parent.mkdir(parents=True, exist_ok=True)
    args.report.write_text(json.dumps(report, indent=2) + "\n")
    print("wrote", args.report)


if __name__ == "__main__":
    main()
