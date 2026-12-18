/**
 * Turn a mic buffer into text, on this PC.
 *
 * The default is Whisper large-v3-turbo on the GPU (DirectML on Windows).
 * It shares the ONNX helper with Kokoro. That process loads Kokoro first,
 * then Whisper, and never runs two models at once. If the helper crashes,
 * Flip stays open and starts it again. The model files are cached under
 * Flip's data folder. If the GPU session does not start, the helper loads
 * the small English model on the CPU and the log says why.
 *
 * Optional engine: whisper.cpp. Point stt.whisperCppExe and
 * stt.whisperCppModel at a build you downloaded, and set stt.engine to
 * "whisper.cpp".
 *
 * English-only models (the name ends in .en) must not be given a language
 * option. The turbo model is pinned to English.
 */

import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { pcm16ToFloat32, resampleLinear, encodeWavPcm16 } from "../logic/audio.js";
import { onOnnxMessage, postOnnx, releaseOnnx, retainOnnx } from "./onnx-client.js";
import { cleanWhisperOutput, transcriptProblems } from "../logic/transcript.js";
import { keepWakeTranscript } from "../logic/wake.js";
import { cancelAmbientWhisper, closeSttWindow, loadWebGpu, probeWebGpu, transcribeWebGpu } from "./stt-window.js";
import { describeDtype, FALLBACK_MODEL, speechLoadPlan, transcribeOptions } from "../logic/stt-plan.js";
import { MODELS, TTS_DIR } from "./paths.js";
import { log } from "./log.js";

let hooked = false;
let disposed = false;
let firstDmlTimed = false;
let activeRuntime = "helper";
let loadGeneration = 0;
let loadedKey = "";
let readyPromise = null;
let active = null;
let nextRequest = 0;
const pending = new Map();
let progressKey = "";
const GPU_TRANSCRIBE_MS = 12000;

function onWorkerMessage(message) {
  if (message.type === "reset") {
    for (const [key, job] of pending.entries()) {
      if (String(key).startsWith("load:")) continue;
      job.reject(new Error(message.message));
      pending.delete(key);
    }
    // Whisper on WebGPU lives in the hidden GPU window, not in the helper.
    // A helper crash must not throw away that ready model or swap the
    // resolved ready promise for one that only the helper could resolve.
    if (activeRuntime === "webgpu") return;
    active = null;
    if (loadGeneration) {
      readyPromise = new Promise((resolve, reject) => {
        pending.set(`load:${loadGeneration}`, { resolve, reject });
      });
    }
    return;
  }
  if (String(message.op || "").startsWith("kokoro")) return;
  if (message.source && message.source !== "whisper") return;
  if (message.type === "progress") {
    const bucket = `${message.status}|${message.file}|${message.progress == null ? "" : Math.floor(message.progress / 25)}`;
    if (bucket === progressKey) return;
    progressKey = bucket;
    const percent = message.progress == null ? "" : ` ${message.progress}%`;
    log("info", `Speech model: ${message.status} ${message.file}${percent}`.replace(/\s+/g, " ").trim());
    return;
  }
  if (message.type === "log") {
    log(message.level === "error" ? "error" : "info", message.message);
    return;
  }
  if (message.type === "whisper-ready") {
    if (message.id !== loadGeneration) return;
    active = message.attempt;
    const how = describeDtype(active.dtype);
    log("info", `Speech model ready (${active.model} on ${active.device}, ${how}).`);
    pending.get(`load:${message.id}`)?.resolve(active);
    pending.delete(`load:${message.id}`);
    return;
  }
  if (message.type === "text") {
    pending.get(message.id)?.resolve(message);
    pending.delete(message.id);
    return;
  }
  if (message.type === "error") {
    const key = message.op === "whisper-load" ? `load:${message.id}` : message.id;
    const job = pending.get(key);
    job?.reject(new Error(message.message));
    pending.delete(key);
  }
}

function ensureWorker() {
  if (disposed || hooked) return;
  hooked = true;
  fs.mkdir(MODELS, { recursive: true }).catch(() => {});
  retainOnnx("stt");
  onOnnxMessage(onWorkerMessage);
}

function ensureLoaded(settings) {
  if (disposed) return Promise.reject(new Error("Speech has stopped."));
  ensureWorker();
  const key = `${settings?.stt?.device}|${settings?.stt?.model}`;
  if (readyPromise && loadedKey === key) return readyPromise;
  loadedKey = key;
  active = null;
  const staleId = loadGeneration;
  const id = ++loadGeneration;
  pending.get(`load:${staleId}`)?.resolve(null);
  pending.delete(`load:${staleId}`);
  log("info", "Speech model is loading in the background.");
  readyPromise = (async () => {
    const webgpu = settings?.stt?.device === "cpu" ? false : await probeWebGpu();
    const plan = speechLoadPlan({
      device: settings?.stt?.device,
      model: settings?.stt?.model,
      webgpu,
    });
    if (!webgpu && plan.device !== "cpu") {
      log("info", "Speech: WebGPU is not available, so DirectML is not used. Using the English CPU model.");
    }
    let lastError = null;
    for (const attempt of plan.attempts) {
      try {
        if (attempt.device === "webgpu") {
          activeRuntime = "webgpu";
          log("info", `Loading speech model ${attempt.model} on webgpu (${describeDtype(attempt.dtype)}).`);
          await loadWebGpu(attempt, transcribeOptions(attempt.model, 16000));
          active = attempt;
          activeRuntime = "webgpu";
          log("info", `Speech model ready (${attempt.model} on webgpu, ${describeDtype(attempt.dtype)}).`);
          return active;
        }
        const ready = await new Promise((resolve, reject) => {
          pending.set(`load:${id}`, { resolve, reject });
          postOnnx({ type: "whisper-load", id, cacheDir: MODELS, attempts: [attempt] });
        });
        active = ready || attempt;
        activeRuntime = "helper";
        return active;
      } catch (error) {
        lastError = error;
        if (attempt.device === "webgpu") activeRuntime = "helper";
        log("error", `Speech model did not start on ${attempt.device} (${attempt.model}): ${error.message}`);
      }
    }
    throw lastError || new Error("The speech model did not load.");
  })().catch((error) => {
    if (loadedKey === key) {
      readyPromise = null;
      loadedKey = "";
    }
    throw error;
  });
  return readyPromise;
}

function preloadFallback(settings) {
  if (disposed || settings?.stt?.engine === "whisper.cpp") return;
  ensureWorker();
  postOnnx({ type: "whisper-preload-fallback", cacheDir: MODELS });
}

export function prewarmSpeech(settings) {
  if (disposed) return;
  if (settings?.stt?.engine === "whisper.cpp") return;
  ensureLoaded(settings).then(() => {
    preloadFallback(settings);
  }).catch((error) => {
    log("error", `Speech model did not load. ${error.message}`);
  });
}

export function disposeSpeech() {
  disposed = true;
  loadGeneration += 1;
  for (const job of pending.values()) job.reject(new Error("stopped"));
  pending.clear();
  releaseOnnx("stt");
  closeSttWindow();
}

function askWorker(samples, fallback = false, promptText = "", { confirm = false } = {}) {
  const id = ++nextRequest;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    postOnnx({
      type: confirm ? "whisper-confirm" : (fallback ? "whisper-fallback" : "whisper-transcribe"),
      id,
      samples,
      cacheDir: MODELS,
      promptText,
    });
  });
}

export function preemptRollingWhisper() {
  postOnnx({ type: "whisper-cancel" });
  cancelAmbientWhisper();
}

function transcribeOnGpu(samples, model, promptText = "", onDispatched, { confirm = false } = {}) {
  const options = transcribeOptions(model, samples.length);
  if (promptText) options.promptText = promptText;
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error("WebGPU speech timed out.")), GPU_TRANSCRIBE_MS);
  });
  return Promise.race([
    transcribeWebGpu(samples, model, options, onDispatched, { confirm }),
    timeout,
  ]).finally(() => clearTimeout(timer));
}

function logTiming(result, sampleCount) {
  const audioMs = (sampleCount / 16000) * 1000;
  const times = audioMs > 0 ? result.ms / audioMs : 0;
  let note = "";
  if ((result.device === "webgpu" || result.device === "dml") && !firstDmlTimed && result.ms > audioMs) {
    note = " The first GPU run can be slower while the shaders compile. Later questions are faster.";
  }
  if (result.device === "webgpu" || result.device === "dml") firstDmlTimed = true;
  log(
    "info",
    `Speech: ${result.model} on ${result.device} transcribed ${(audioMs / 1000).toFixed(1)}s of audio in ${result.ms} ms (${times.toFixed(2)}x the audio).${note}`,
  );
}

function runProcess(exe, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(exe, args, { windowsHide: true });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error("whisper.cpp took too long and was stopped."));
    }, 60_000);
    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(new Error(`Could not start whisper.cpp at ${exe}. ${error.message}`));
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        reject(new Error(`whisper.cpp exited with code ${code}. ${stderr.slice(0, 300)}`));
        return;
      }
      resolve({ stdout, stderr });
    });
  });
}

function floatToInt16(samples) {
  const output = new Int16Array(samples.length);
  for (let index = 0; index < samples.length; index += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[index]));
    output[index] = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
  }
  return output;
}

async function runWhisperCpp(audio, settings) {
  const exe = settings.stt.whisperCppExe;
  const model = settings.stt.whisperCppModel;
  if (!exe || !model) {
    throw new Error(
      'whisper.cpp is selected in settings.json, but stt.whisperCppExe or stt.whisperCppModel is empty. Fill both paths, or set stt.engine back to "transformers".',
    );
  }
  try {
    await fs.access(exe);
    await fs.access(model);
  } catch {
    throw new Error("The whisper.cpp program or model file was not found. Check the paths in settings.json.");
  }

  await fs.mkdir(TTS_DIR, { recursive: true });
  const wavPath = path.join(os.tmpdir(), `flip-${Date.now()}.wav`);
  await fs.writeFile(wavPath, encodeWavPcm16(floatToInt16(audio), 16000));
  try {
    const started = Date.now();
    const { stdout, stderr } = await runProcess(exe, ["-m", model, "-f", wavPath, "-l", "en", "--no-timestamps", "-nt"]);
    log("info", `Speech: whisper.cpp transcribed in ${Date.now() - started} ms.`);
    return cleanWhisperOutput(stdout) || cleanWhisperOutput(stderr);
  } finally {
    await fs.rm(wavPath, { force: true });
  }
}

/**
 * @param {Int16Array} pcm 16-bit mono samples
 * @param {number} sampleRate
 */
export async function transcribePcm(pcm, sampleRate, settings, { promptText = "", onDispatched, confirm = false } = {}) {
  if (!pcm || pcm.length === 0) return "";
  const floats = pcm16ToFloat32(pcm);
  const audio = sampleRate === 16000 ? floats : resampleLinear(floats, sampleRate, 16000);
  if (settings.stt.engine === "whisper.cpp") return runWhisperCpp(audio, settings);

  await ensureLoaded(settings);
  if (!active) throw new Error("The speech model is not loaded.");
  const samples = new Float32Array(audio);
  log("info", `Speech: sending ${samples.length} samples (${(samples.length / 16000).toFixed(1)}s) to ${active.model}.`);
  if (confirm) preemptRollingWhisper();
  let result;
  if (activeRuntime === "webgpu") {
    const pending = transcribeOnGpu(samples, active.model, promptText, onDispatched, { confirm });
    try {
      result = await pending;
    } catch (error) {
      log("info", `Speech: WebGPU did not finish (${error.message}). Using the CPU fallback.`);
      result = await askWorker(samples, true, promptText);
    }
  } else {
    const pending = askWorker(samples, false, promptText, { confirm });
    onDispatched?.();
    result = await pending;
  }
  logTiming(result, samples.length);
  let text = cleanWhisperOutput(result.text || "");
  const problem = transcriptProblems(text);
  if (problem.junk && result.model !== FALLBACK_MODEL && keepWakeTranscript(text)) {
    log("info", "Speech: first transcript has the wake phrase, so it is kept.");
  } else if (problem.junk && result.model !== FALLBACK_MODEL) {
    log("info", `Speech: transcript looks wrong (${problem.reasons.join(", ")}). Re-running on ${FALLBACK_MODEL}.`);
    const cpu = await askWorker(samples, true, promptText);
    logTiming(cpu, samples.length);
    text = cleanWhisperOutput(cpu.text || "");
    log("info", `Speech: used the CPU fallback (${FALLBACK_MODEL}).`);
  } else {
    log("info", `Speech: used the ${result.device} transcript (${result.model}).`);
  }
  return text;
}
