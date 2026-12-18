/**
 * Kokoro and Whisper live in this helper process.
 *
 * A crash inside onnxruntime stays here. Flip's window keeps running and
 * starts this process again. Loads and warmups take the one ORT queue in
 * order: Kokoro, its warmup, then Whisper. A sentence jumps ahead of a
 * Whisper warmup that has not started. Nothing overlaps a session.run.
 */

import { createOrtQueue, runInOrder } from "../logic/ort-queue.js";

const parentPort = process.parentPort;
import { FALLBACK_MODEL, promptIdsFor, transcribeOptions, wakePromptIds } from "../logic/stt-plan.js";

const queue = createOrtQueue();
const MODEL_ID = "onnx-community/Kokoro-82M-v1.0-ONNX";

let kokoro = null;
let transcriber = null;
let loaded = null;
let cpuTranscriber = null;
let cpuPrompt = null;
let promptNoted = false;

function promptFor(pipeline) {
  const ids = wakePromptIds(pipeline);
  if (!ids && !promptNoted) {
    promptNoted = true;
    post({
      type: "log",
      source: "whisper",
      message: "Speech: this Whisper build does not apply a prompt, so Hey Flip is matched from the transcript.",
    });
  }
  return ids;
}

function post(message) {
  parentPort.postMessage(message);
}

function report(source, info) {
  const progress = Number.isFinite(info?.progress) ? Math.round(info.progress) : null;
  post({
    type: "progress",
    source,
    status: info?.status || "working",
    file: info?.file || "",
    progress,
  });
}

async function loadKokoro(cacheDir) {
  const { env } = await import("@huggingface/transformers");
  const { KokoroTTS } = await import("kokoro-js");
  env.cacheDir = cacheDir;
  env.allowLocalModels = true;
  const attempts = ["q8", "fp16"];
  let lastError = null;
  for (const dtype of attempts) {
    try {
      post({ type: "log", source: "kokoro", message: `Loading Kokoro (${dtype}).` });
      kokoro = await KokoroTTS.from_pretrained(MODEL_ID, {
        dtype,
        device: "cpu",
        progress_callback: (info) => report("kokoro", info),
      });
      post({ type: "log", source: "kokoro", message: `Kokoro loaded (${dtype}).` });
      return;
    } catch (error) {
      lastError = error;
      post({ type: "log", source: "kokoro", message: `Kokoro ${dtype} did not load: ${error.message}` });
    }
  }
  throw lastError || new Error("Kokoro did not load.");
}

async function warmupKokoro() {
  await kokoro.generate("Hi.", { voice: "af_heart", speed: 1 });
  post({ type: "log", source: "kokoro", message: "Kokoro warmup finished." });
}

async function loadWhisper(cacheDir, attempt) {
  const { pipeline, env } = await import("@huggingface/transformers");
  env.cacheDir = cacheDir;
  env.allowLocalModels = true;
  const model = await pipeline("automatic-speech-recognition", attempt.model, {
    device: attempt.device,
    dtype: attempt.dtype,
    progress_callback: (info) => report("whisper", info),
  });
  transcriber = model;
  loaded = attempt;
  cpuPrompt = null;
}

async function warmupWhisper() {
  const silence = new Float32Array(16000);
  await transcriber(silence, transcribeOptions(loaded.model));
  post({ type: "log", source: "whisper", message: "Whisper warmup finished." });
}

async function ensureCpuWhisper(cacheDir) {
  if (cpuTranscriber) return;
  if (loaded?.model === FALLBACK_MODEL && loaded?.device === "cpu" && transcriber) {
    cpuTranscriber = transcriber;
    cpuPrompt = promptFor(cpuTranscriber);
    return;
  }
  const { pipeline, env } = await import("@huggingface/transformers");
  env.cacheDir = cacheDir;
  env.allowLocalModels = true;
  post({ type: "log", source: "whisper", message: `Loading speech model ${FALLBACK_MODEL} on cpu.` });
  cpuTranscriber = await pipeline("automatic-speech-recognition", FALLBACK_MODEL, {
    device: "cpu",
    dtype: "q8",
    progress_callback: (info) => report("whisper", info),
  });
  cpuPrompt = promptFor(cpuTranscriber);
}

async function accept(message) {
  if (message.type === "kokoro-cancel") {
    queue.cancelPending("kokoro-generate");
    return;
  }
  if (message.type === "kokoro-load") {
    await runInOrder(queue, [
      { label: "kokoro-load", run: () => loadKokoro(message.cacheDir) },
      { label: "kokoro-warmup", run: () => warmupKokoro() },
    ], { priority: 2 });
    post({ type: "kokoro-ready" });
    return;
  }
  if (message.type === "kokoro-generate") {
    await queue.run("kokoro-generate", async () => {
      if (!kokoro) throw new Error("Kokoro is not loaded.");
      const audio = await kokoro.generate(message.text, {
        voice: message.voice,
        speed: message.speed,
      });
      post({
        type: "audio",
        id: message.id,
        samples: new Float32Array(audio.audio),
        sampleRate: audio.sampling_rate,
      });
    }, { priority: 10 });
    return;
  }
  if (message.type === "whisper-load") {
    let lastError = null;
    for (const attempt of message.attempts || []) {
      try {
        post({
          type: "log",
          source: "whisper",
          message: `Loading speech model ${attempt.model} on ${attempt.device}.`,
        });
        await queue.run("whisper-load", () => loadWhisper(message.cacheDir, attempt), { priority: 1 });
        await queue.run("whisper-warmup", () => warmupWhisper(), { priority: 0 });
        post({ type: "whisper-ready", id: message.id, attempt });
        return;
      } catch (error) {
        lastError = error;
        transcriber = null;
        loaded = null;
        post({
          type: "log",
          source: "whisper",
          level: "error",
          message: `Speech model did not start on ${attempt.device} (${attempt.model}): ${error.message}`,
        });
      }
    }
    throw lastError || new Error("The speech model did not load.");
  }
  if (message.type === "whisper-preload-fallback") {
    await queue.run("whisper-fallback-load", () => ensureCpuWhisper(message.cacheDir), { priority: 0 });
    post({ type: "log", source: "whisper", message: `Fallback speech model ready (${FALLBACK_MODEL}).` });
    return;
  }
  if (message.type === "whisper-cancel") {
    queue.cancelPending("whisper-transcribe");
    queue.cancelPending("whisper-fallback");
    return;
  }
  if (message.type === "whisper-transcribe" || message.type === "whisper-fallback" || message.type === "whisper-confirm") {
    const label = message.type === "whisper-confirm" ? "whisper-confirm" : message.type;
    const priority = message.type === "whisper-confirm" ? 8 : 5;
    await queue.run(label, async () => {
      const started = Date.now();
      let model = transcriber;
      let info = loaded;
      if (message.type === "whisper-fallback") {
        await ensureCpuWhisper(message.cacheDir);
        model = cpuTranscriber;
        info = { model: FALLBACK_MODEL, device: "cpu" };
      }
      if (!model || !info) throw new Error("The speech model is not loaded.");
      const promptIds = message.promptText
        ? promptIdsFor(model, message.promptText)
        : (model === cpuTranscriber ? cpuPrompt : promptFor(model));
      const result = await model(message.samples, transcribeOptions(info.model, message.samples?.length, promptIds));
      const text = typeof result === "string" ? result : (result?.text || "");
      post({
        type: "text",
        id: message.id,
        text,
        ms: Date.now() - started,
        model: info.model,
        device: info.device,
        fallback: message.type === "whisper-fallback",
      });
    }, { priority });
  }
}

parentPort.on("message", (event) => {
  const message = event.data;
  accept(message).catch((error) => {
    if (error?.message === "stopped") return;
    post({
      type: "error",
      id: message.id,
      op: message.type,
      message: error?.message || String(error),
    });
  });
});
