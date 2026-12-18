"""Local Qwen3-TTS server for Flip.

Listens on 127.0.0.1 only. Loads the CustomVoice weights from disk.
Does not start Gradio and does not talk to the network.
"""

import argparse
import os
import sys

_SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
_APP_ROOT = os.path.dirname(_SCRIPT_DIR)
os.environ["HF_HUB_OFFLINE"] = "1"
os.environ["TRANSFORMERS_OFFLINE"] = "1"
os.environ["HF_HUB_DISABLE_TELEMETRY"] = "1"
os.environ["GRADIO_ANALYTICS_ENABLED"] = "False"
os.environ["ORT_DISABLE_TELEMETRY"] = "1"
os.environ["HF_HOME"] = os.path.join(_APP_ROOT, "qwen-cache", "hf")

# Only these two ids are accepted. Each maps to one folder under qwen-models/.
MODEL_FOLDERS = {
    "0.6B": "Qwen3-TTS-12Hz-0.6B-CustomVoice",
    "1.7B": "Qwen3-TTS-12Hz-1.7B-CustomVoice",
}
SPEAKERS = {
    "aiden": "Aiden",
    "ryan": "Ryan",
    "serena": "Serena",
}


def canonical_speaker(value):
    if not isinstance(value, str) or not value.strip():
        return "Aiden"
    return SPEAKERS.get(value.strip().lower())


def parse_args(argv):
    parser = argparse.ArgumentParser(add_help=True)
    parser.add_argument("--parent-pid", type=int, required=True)
    parser.add_argument("--model", required=True)
    args = parser.parse_args(argv)
    if args.model not in MODEL_FOLDERS:
        sys.stderr.write(f"Unknown Qwen model {args.model!r}. Use 0.6B or 1.7B.\n")
        sys.stderr.flush()
        raise SystemExit(2)
    return args


if __name__ == "__main__":
    _CLI = parse_args(sys.argv[1:])
    MODEL_DIR = os.path.join(_APP_ROOT, "qwen-models", MODEL_FOLDERS[_CLI.model])
else:
    _CLI = None
    MODEL_DIR = ""

import json
import threading
import time
import io
import ctypes
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import numpy as np
import soundfile as sf
import torch
from qwen_tts import Qwen3TTSModel

HOST = "127.0.0.1"
PORT = 8765
MAX_CHARS = 2000
TARGET_RATE = 24000

_model = None
_speakers = []
_load_error = ""
_gen_lock = threading.Lock()


def _watch_parent(pid):
    pid = int(pid)
    if os.name == "nt":
        try:
            synchronize = 0x00100000
            kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
            handle = kernel32.OpenProcess(synchronize, False, pid)
            if handle:
                kernel32.WaitForSingleObject(handle, 0xFFFFFFFF)
                os._exit(0)
        except Exception:
            pass
    while True:
        time.sleep(0.5)
        try:
            os.kill(pid, 0)
        except OSError:
            os._exit(0)


def _speaker_names(model):
    for attr in ("supported_speakers", "speakers"):
        value = getattr(model, attr, None)
        if isinstance(value, (list, tuple)) and value:
            return [str(item).lower() for item in value]
    config = getattr(model, "config", None)
    if config is not None:
        value = getattr(config, "speakers", None) or getattr(config, "speaker_names", None)
        if isinstance(value, (list, tuple)) and value:
            return [str(item).lower() for item in value]
    return ["serena"]


def _load_model():
    global _model, _speakers, _load_error
    try:
        loaded = Qwen3TTSModel.from_pretrained(
            MODEL_DIR,
            device_map="cuda:0",
            dtype=torch.bfloat16,
            attn_implementation="sdpa",
            local_files_only=True,
        )
        _speakers = _speaker_names(loaded)
        _model = loaded
    except Exception as error:
        _load_error = str(error)
        sys.stderr.write(f"Qwen load failed: {_load_error}\n")
        sys.stderr.flush()


def _as_float(audio):
    if hasattr(audio, "detach"):
        audio = audio.detach().float().cpu().numpy()
    array = np.asarray(audio, dtype=np.float32).reshape(-1)
    return np.nan_to_num(array, copy=False)


def _resample(audio, from_rate, to_rate):
    if from_rate == to_rate or audio.size == 0:
        return audio
    length = max(1, int(round(audio.size * to_rate / from_rate)))
    positions = np.linspace(0, audio.size - 1, length)
    left = np.floor(positions).astype(np.int64)
    right = np.minimum(left + 1, audio.size - 1)
    mix = (positions - left).astype(np.float32)
    return audio[left] * (1.0 - mix) + audio[right] * mix


def _wav_bytes(audio, sample_rate):
    floated = _as_float(audio)
    floated = _resample(floated, int(sample_rate) or TARGET_RATE, TARGET_RATE)
    buffer = io.BytesIO()
    sf.write(buffer, floated, TARGET_RATE, format="WAV", subtype="PCM_16")
    return buffer.getvalue()


def _generate(text, speaker, language, instruct):
    kwargs = {"text": text, "language": language, "speaker": speaker}
    if instruct:
        kwargs["instruct"] = instruct
    with _gen_lock:
        result = _model.generate_custom_voice(**kwargs)
    if isinstance(result, tuple) and len(result) >= 2:
        wavs, sample_rate = result[0], int(result[1])
    else:
        wavs, sample_rate = result, TARGET_RATE
    audio = wavs[0] if isinstance(wavs, (list, tuple)) else wavs
    return _wav_bytes(audio, sample_rate)


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):
        return

    def _send(self, status, body, content_type):
        data = body if isinstance(body, (bytes, bytearray)) else body.encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def _json(self, status, payload):
        self._send(status, json.dumps(payload), "application/json")

    def do_GET(self):
        if self.path.split("?", 1)[0] != "/health":
            self._json(404, {"ok": False})
            return
        if _model is None:
            self._json(503, {"ok": False, "speakers": []})
            return
        self._json(200, {"ok": True, "speakers": _speakers})

    def do_POST(self):
        if self.path.split("?", 1)[0] != "/tts":
            self._json(404, {"ok": False})
            return
        if _model is None:
            self._json(503, {"ok": False})
            return
        length = int(self.headers.get("Content-Length", "0") or "0")
        if length <= 0 or length > 100000:
            self._json(400, {"ok": False})
            return
        try:
            payload = json.loads(self.rfile.read(length).decode("utf-8"))
        except (UnicodeError, json.JSONDecodeError, ValueError):
            self._json(400, {"ok": False})
            return
        text = payload.get("text")
        if not isinstance(text, str):
            self._json(400, {"ok": False})
            return
        text = text.strip()
        if not text or len(text) > MAX_CHARS:
            self._json(400, {"ok": False})
            return
        speaker = canonical_speaker(payload.get("speaker"))
        if not speaker:
            self._json(400, {"ok": False})
            return
        instruct = payload.get("instruct")
        if instruct is not None and not isinstance(instruct, str):
            self._json(400, {"ok": False})
            return
        try:
            wav = _generate(text, speaker, "English", instruct.strip() if isinstance(instruct, str) else "")
        except Exception:
            self._json(500, {"ok": False})
            return
        self._send(200, wav, "audio/wav")


def main():
    if _CLI is None:
        raise SystemExit(2)
    watcher = threading.Thread(target=_watch_parent, args=(_CLI.parent_pid,), daemon=True)
    watcher.start()
    threading.Thread(target=_load_model, daemon=True).start()
    server = ThreadingHTTPServer((HOST, PORT), Handler)
    server.serve_forever()


if __name__ == "__main__":
    main()
