/**
 * Starts the local Qwen server and stops it when Flip exits.
 *
 * The process is bound to 127.0.0.1 inside qwen_server.py. This file
 * only launches that script and watches /health. A crash restarts up to
 * three times (2s, then 10s, then 30s). After that Flip stays on Kokoro.
 */

import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { ROOT, unpackedPath } from "./paths.js";
import { decodeWavPcm16 } from "../logic/wav-pcm.js";
import { qwenSpeakerName } from "../logic/settings.js";

export const QWEN_HOST = "127.0.0.1";
export const QWEN_PORT = 8765;
export const QWEN_HEALTH_URL = `http://${QWEN_HOST}:${QWEN_PORT}/health`;
export const QWEN_TTS_URL = `http://${QWEN_HOST}:${QWEN_PORT}/tts`;
export const QWEN_READY_MS = 90000;
export const QWEN_RESTART_BACKOFFS_MS = [2000, 10000, 30000];
export const QWEN_RESTART_LIMIT = QWEN_RESTART_BACKOFFS_MS.length;
export const QWEN_MODEL_FOLDERS = {
  "0.6B": "Qwen3-TTS-12Hz-0.6B-CustomVoice",
  "1.7B": "Qwen3-TTS-12Hz-1.7B-CustomVoice",
};

/** Prefer the chosen size. If that folder is missing, use the other one. */
export function resolveQwenFolder(choice, existsFolder) {
  const preferred = choice === "1.7B" ? "1.7B" : "0.6B";
  const other = preferred === "0.6B" ? "1.7B" : "0.6B";
  if (existsFolder(QWEN_MODEL_FOLDERS[preferred])) return { model: preferred, fallback: false };
  if (existsFolder(QWEN_MODEL_FOLDERS[other])) return { model: other, fallback: true, missing: preferred };
  return { model: "", fallback: false, missing: preferred };
}

export function qwenOfflineEnv(appRoot, baseEnv = process.env) {
  return {
    ...baseEnv,
    HF_HUB_OFFLINE: "1",
    TRANSFORMERS_OFFLINE: "1",
    HF_HUB_DISABLE_TELEMETRY: "1",
    GRADIO_ANALYTICS_ENABLED: "False",
    ORT_DISABLE_TELEMETRY: "1",
    HF_HOME: path.join(appRoot, "qwen-cache", "hf"),
  };
}

export function createQwenSidecar({
  appRoot = unpackedPath(ROOT),
  spawnImpl = spawn,
  fetchImpl = globalThis.fetch,
  log = () => {},
  getVoice = () => "serena",
  getModel = () => "0.6B",
  getSpeaker = () => "Aiden",
  existsSync = fs.existsSync,
  platform = process.platform,
  pid = process.pid,
  readyMs = QWEN_READY_MS,
  backoffs = QWEN_RESTART_BACKOFFS_MS,
  pollMs = 500,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
  delay = (ms) => new Promise((resolve) => setTimer(resolve, ms)),
} = {}) {
  let child = null;
  let ready = false;
  let stopRequested = false;
  let restarts = 0;
  let slowLogged = false;
  let startedAt = 0;
  let pollTimer = null;
  let onHealthy = () => {};
  let warming = null;
  const pythonPath = path.join(appRoot, "qwen-venv", "Scripts", "python.exe");
  const scriptPath = path.join(appRoot, "qwen-server", "qwen_server.py");

  function writeStderr(chunk) {
    const text = String(chunk || "");
    for (const line of text.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      log(`Qwen: ${trimmed.slice(0, 300)}`);
    }
  }

  async function checkHealth() {
    try {
      const response = await fetchImpl(QWEN_HEALTH_URL);
      if (!response?.ok) return false;
      const body = await response.json();
      return Boolean(body?.ok);
    } catch {
      return false;
    }
  }

  function killChild() {
    if (!child) return;
    const childPid = child.pid;
    const running = child;
    child = null;
    ready = false;
    if (platform === "win32" && childPid) {
      spawnImpl("taskkill", ["/PID", String(childPid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
      return;
    }
    try {
      running.kill("SIGKILL");
    } catch {
      // Already gone.
    }
  }

  async function markReady() {
    if (ready || stopRequested || !child) return ready;
    if (warming) return warming;
    warming = (async () => {
      if (!(await checkHealth())) return false;
      if (stopRequested || !child) return false;
      log("Qwen: warming the voice.");
      try {
        await synthesize("Ready.");
      } catch {
        return false;
      }
      if (stopRequested || !child) return false;
      ready = true;
      onHealthy();
      log("Qwen: ready.");
      return true;
    })().finally(() => {
      warming = null;
    });
    return warming;
  }

  function schedulePoll() {
    clearTimer(pollTimer);
    pollTimer = setTimer(async () => {
      if (!child || stopRequested) return;
      if (!ready) await markReady();
      if (!ready && startedAt && Date.now() - startedAt > readyMs && !slowLogged) {
        slowLogged = true;
        log("Qwen: not ready after 90s. Using Kokoro.");
      }
      if (child && !stopRequested) schedulePoll();
    }, pollMs);
  }

  function onExit() {
    child = null;
    ready = false;
    clearTimer(pollTimer);
    if (stopRequested) return;
    if (getVoice() !== "serena") return;
    if (restarts >= QWEN_RESTART_LIMIT) {
      log("Qwen: sidecar crashed 3 times. Staying on Kokoro.");
      return;
    }
    const wait = backoffs[restarts] ?? backoffs[backoffs.length - 1] ?? 30000;
    restarts += 1;
    log(`Qwen: sidecar exited. Restart ${restarts} of ${QWEN_RESTART_LIMIT} in ${wait} ms.`);
    setTimer(() => {
      start().catch(() => {});
    }, wait);
  }

  async function start({ user = false } = {}) {
    if (getVoice() !== "serena") return false;
    if (!existsSync(pythonPath)) {
      ready = false;
      log("Qwen: Qwen is selected, but qwen-venv is missing. Using Kokoro.");
      return false;
    }
    if (child) return ready;
    const picked = resolveQwenFolder(getModel(), (folder) => existsSync(path.join(appRoot, "qwen-models", folder)));
    if (!picked.model) {
      ready = false;
      log("Qwen: neither 0.6B nor 1.7B is installed. Using Kokoro.");
      return false;
    }
    if (picked.fallback) log(`Qwen: ${picked.missing} is missing. Using ${picked.model}.`);
    if (user) restarts = 0;
    stopRequested = false;
    slowLogged = false;
    startedAt = Date.now();
    child = spawnImpl(pythonPath, [scriptPath, "--parent-pid", String(pid), "--model", picked.model], {
      windowsHide: true,
      cwd: appRoot,
      env: qwenOfflineEnv(appRoot),
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.stderr?.on?.("data", writeStderr);
    child.on?.("exit", onExit);
    const deadline = Date.now() + readyMs;
    while (child && !stopRequested && Date.now() < deadline) {
      if (await markReady()) {
        schedulePoll();
        return true;
      }
      await delay(pollMs);
    }
    if (child && !stopRequested) schedulePoll();
    if (!ready && !stopRequested && !slowLogged) {
      slowLogged = true;
      log("Qwen: not ready after 90s. Using Kokoro.");
    }
    return ready;
  }

  function stop() {
    stopRequested = true;
    clearTimer(pollTimer);
    killChild();
    ready = false;
  }

  function currentSpeaker() {
    return qwenSpeakerName(getSpeaker()) || "Aiden";
  }

  async function synthesize(text, signal) {
    const response = await fetchImpl(QWEN_TTS_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text, speaker: currentSpeaker(), language: "English" }),
      signal,
    });
    if (!response?.ok) throw new Error(`http-${response?.status || "error"}`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    return decodeWavPcm16(bytes);
  }

  return {
    start,
    stop,
    synthesize,
    isReady: () => ready,
    onHealthy(listener) {
      onHealthy = typeof listener === "function" ? listener : () => {};
    },
  };
}
