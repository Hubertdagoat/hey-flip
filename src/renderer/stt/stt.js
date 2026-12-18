/**
 * Kokoro and Whisper on the GPU, in a hidden window.
 *
 * Electron's browser has WebGPU. The ONNX helper is Node, and Node's
 * runtime does not. One queue runs every load, warmup, and inference.
 * A sentence cuts in front of a Whisper warmup. Two models never run
 * at the same time.
 *
 * The import map in index.html resolves onnxruntime-common and
 * onnxruntime-web. Without it the page dies on that bare specifier.
 */

import { createOrtQueue } from "../../logic/ort-queue.js";
import { promptIdsFor, wakePromptIds } from "../../logic/stt-plan.js";
import { GPU_JOB_PRIORITY, webGpuIsUsable } from "../../logic/tts-plan.js";

const KOKORO_MODEL = "onnx-community/Kokoro-82M-v1.0-ONNX";
const wasmRoot = new URL("../../../node_modules/onnxruntime-web/dist/", import.meta.url).href;

const queue = createOrtQueue();
let transformers = null;
let transcriber = null;
let loadedKey = "";
let wakePrompt = null;
let promptNoted = false;
let kokoro = null;
let kokoroKey = "";
let kokoroLib = null;

function reply(payload) {
  window.flipStt.reply(payload);
}

async function library() {
  if (!transformers) {
    transformers = await import("../../../node_modules/@huggingface/transformers/dist/transformers.web.js");
    transformers.env.allowLocalModels = true;
    transformers.env.backends.onnx.wasm.wasmPaths = wasmRoot;
    transformers.env.backends.onnx.wasm.numThreads = 1;
  }
  return transformers;
}

async function kokoroLibrary() {
  if (!kokoroLib) {
    kokoroLib = await import("../../../node_modules/kokoro-js/dist/kokoro.web.js");
    kokoroLib.env.wasmPaths = wasmRoot;
  }
  return kokoroLib;
}

async function adapterInfo(adapter) {
  let info = adapter.info || null;
  if (!info && typeof adapter.requestAdapterInfo === "function") {
    try {
      info = await adapter.requestAdapterInfo();
    } catch {
      info = null;
    }
  }
  info = info || {};
  return {
    vendor: info.vendor || "",
    architecture: info.architecture || "",
    device: info.device || "",
    description: info.description || "",
    fallback: Boolean(info.isFallbackAdapter),
  };
}

async function probe() {
  if (!navigator.gpu) return { ok: false, reason: "WebGPU is not in this window." };
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
  if (!adapter) return { ok: false, reason: "No WebGPU adapter." };
  const info = await adapterInfo(adapter);
  if (!webGpuIsUsable(info)) {
    return { ok: false, reason: "WebGPU adapter is a software fallback.", adapter: info };
  }
  return { ok: true, adapter: info };
}

async function loadKokoro(payload) {
  const { KokoroTTS } = await kokoroLibrary();
  const dtype = payload.dtype || "fp32";
  const key = `webgpu|${dtype}`;
  if (kokoro && kokoroKey === key) return { ok: true, device: "webgpu", dtype };
  kokoro = await KokoroTTS.from_pretrained(KOKORO_MODEL, {
    dtype,
    device: "webgpu",
    progress_callback: (info) => {
      const percent = info?.progress == null ? "" : ` ${Math.round(info.progress)}%`;
      reply({
        type: "log",
        message: `Kokoro WebGPU: ${info?.status || "working"} ${info?.file || ""}${percent}`.replace(/\s+/g, " ").trim(),
      });
    },
  });
  kokoroKey = key;
  await kokoro.generate("Hi.", { voice: payload.voice || "af_heart", speed: 1 });
  return { ok: true, device: "webgpu", dtype };
}

async function generateKokoro(payload) {
  if (!kokoro) throw new Error("Kokoro is not loaded on WebGPU.");
  const started = performance.now();
  const audio = await kokoro.generate(payload.text, {
    voice: payload.voice || "af_heart",
    speed: Number(payload.speed) || 1,
  });
  const samples = audio?.audio || audio?.data;
  if (!samples?.length) throw new Error("Kokoro returned no audio.");
  return {
    ok: true,
    samples,
    sampleRate: audio.sampling_rate || audio.sampleRate || 24000,
    synthMs: Math.round(performance.now() - started),
    device: "webgpu",
  };
}

async function loadWhisper(payload) {
  const { pipeline } = await library();
  const key = `${payload.model}|${JSON.stringify(payload.dtype)}`;
  if (transcriber && loadedKey === key) return { ok: true };
  transcriber = await pipeline("automatic-speech-recognition", payload.model, {
    device: "webgpu",
    dtype: payload.dtype,
    progress_callback: (info) => {
      const percent = info?.progress == null ? "" : ` ${Math.round(info.progress)}%`;
      reply({
        type: "log",
        message: `Whisper WebGPU: ${info?.status || "working"} ${info?.file || ""}${percent}`.replace(/\s+/g, " ").trim(),
      });
    },
  });
  loadedKey = key;
  wakePrompt = wakePromptIds(transcriber);
  if (!wakePrompt && !promptNoted) {
    promptNoted = true;
    reply({
      type: "log",
      message: "Speech: this Whisper build does not apply a prompt, so Hey Flip is matched from the transcript.",
    });
  }
  return { ok: true };
}

async function warmupWhisper(payload) {
  if (!transcriber) throw new Error("The WebGPU speech model is not loaded.");
  await transcriber(new Float32Array(16000), payload.options || { return_timestamps: false });
  return { ok: true };
}

async function transcribe(payload) {
  if (!transcriber) throw new Error("The WebGPU speech model is not loaded.");
  const samples = payload.samples instanceof Float32Array
    ? payload.samples
    : Float32Array.from(Object.values(payload.samples || {}));
  const started = performance.now();
  const options = { ...(payload.options || {}) };
  const promptText = options.promptText || "";
  delete options.promptText;
  const requested = promptText ? promptIdsFor(transcriber, promptText) : null;
  const prompt = promptText ? requested : wakePrompt;
  if (prompt) options.prompt_ids = prompt;
  const result = await transcriber(samples, options);
  const text = typeof result === "string" ? result : (result?.text || "");
  return {
    ok: true,
    text,
    ms: Math.round(performance.now() - started),
    model: payload.model,
    device: "webgpu",
  };
}

function handle(payload) {
  if (payload.type === "probe") return probe();
  if (payload.type === "kokoro-cancel") {
    queue.cancelPending("kokoro-generate");
    return Promise.resolve({ ok: true });
  }
  if (payload.type === "kokoro-load") {
    return queue.run("kokoro-load", () => loadKokoro(payload), { priority: GPU_JOB_PRIORITY.kokoroLoad });
  }
  if (payload.type === "kokoro-generate") {
    return queue.run("kokoro-generate", () => generateKokoro(payload), { priority: GPU_JOB_PRIORITY.kokoroGenerate });
  }
  if (payload.type === "load") {
    return queue.run("whisper-load", () => loadWhisper(payload), { priority: GPU_JOB_PRIORITY.whisperLoad })
      .then(() => queue.run("whisper-warmup", () => warmupWhisper(payload), { priority: GPU_JOB_PRIORITY.whisperWarmup }));
  }
  if (payload.type === "whisper-cancel") {
    queue.cancelPending("whisper-transcribe");
    return Promise.resolve({ ok: true });
  }
  if (payload.type === "transcribe") {
    const label = payload.confirm ? "whisper-confirm" : "whisper-transcribe";
    const priority = payload.confirm ? GPU_JOB_PRIORITY.whisperConfirm : GPU_JOB_PRIORITY.whisperTranscribe;
    return queue.run(label, () => transcribe(payload), { priority });
  }
  return Promise.reject(new Error(`Unknown speech command ${payload.type}.`));
}

window.flipStt.onCommand((payload) => {
  const id = payload?.id;
  Promise.resolve()
    .then(() => handle(payload))
    .then((result) => reply({ id, ...result }))
    .catch((error) => {
      if (error?.message === "stopped") return;
      reply({ id, ok: false, reason: error?.message || String(error) });
    });
});

reply({ type: "booted", ok: true });
