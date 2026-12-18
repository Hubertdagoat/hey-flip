/**
 * Hidden window for WebGPU Whisper. It stays off screen and off the taskbar.
 * If the page cannot see a GPU, hearing uses the CPU model instead.
 */

import path from "node:path";
import { BrowserWindow, ipcMain } from "electron";
import { ROOT } from "./paths.js";
import { log } from "./log.js";

let win = null;
let booted = null;
let seq = 0;
const pending = new Map();

function onReply(_event, payload) {
  if (payload?.type === "log") {
    if (payload.message) log("info", payload.message);
    return;
  }
  if (payload?.type === "booted") {
    booted?.(payload);
    booted = null;
    if (!payload.ok) log("error", `WebGPU speech window: ${payload.reason}`);
    return;
  }
  const job = pending.get(payload?.id);
  if (!job) return;
  pending.delete(payload.id);
  clearTimeout(job.timer);
  if (payload.ok) job.resolve(payload);
  else job.reject(new Error(payload.reason || "WebGPU speech failed."));
}

function ensureWindow() {
  if (win && !win.isDestroyed()) return win;
  win = new BrowserWindow({
    show: false,
    width: 320,
    height: 240,
    skipTaskbar: true,
    focusable: false,
      webPreferences: {
      preload: path.join(ROOT, "src/preload/stt.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      webSecurity: false,
      backgroundThrottling: false,
    },
  });
  ipcMain.on("flip:stt-reply", onReply);
  const boot = new Promise((resolve) => {
    booted = resolve;
  });
  win.webContents.on("did-fail-load", (_event, code, description) => {
    log("error", `WebGPU speech window failed to load (${code} ${description}).`);
    booted?.({ ok: false, reason: description });
    booted = null;
  });
  win.loadFile(path.join(ROOT, "src/renderer/stt/index.html"));
  win._boot = boot;
  return win;
}

function request(payload, timeoutMs, onSent) {
  const window = ensureWindow();
  const id = ++seq;
  return window._boot.then((boot) => {
    if (!boot?.ok && payload.type !== "probe") {
      throw new Error(boot?.reason || "WebGPU speech window did not start.");
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error("WebGPU speech timed out."));
      }, timeoutMs);
      pending.set(id, { resolve, reject, timer });
      window.webContents.send("flip:stt", { ...payload, id });
      onSent?.();
    });
  });
}

let probed = null;

function logAdapter(result) {
  const info = result?.adapter || {};
  const name = info.description || "unnamed adapter";
  const fallback = info.fallback ? " fallback" : "";
  log(
    "info",
    `WebGPU adapter: ${name}${fallback} (vendor ${info.vendor || "?"}, architecture ${info.architecture || "?"}, device ${info.device || "?"}).`,
  );
}

export function probeWebGpu() {
  if (!probed) {
    probed = request({ type: "probe" }, 8000).then(
      (result) => {
        if (result?.adapter) logAdapter(result);
        if (!result?.ok) {
          log("info", `WebGPU is not available (${result?.reason || "no adapter"}). Using the CPU.`);
          return false;
        }
        return true;
      },
      (error) => {
        log("info", `WebGPU is not available (${error.message}). Using the CPU.`);
        return false;
      },
    );
  }
  return probed;
}

export function loadWebGpu(attempt, options) {
  return request({
    type: "load",
    model: attempt.model,
    dtype: attempt.dtype,
    options,
  }, 180000);
}

export function loadKokoroWebGpu({ dtype = "fp32", voice = "af_heart" } = {}) {
  return request({ type: "kokoro-load", dtype, voice }, 180000);
}

export function generateKokoroWebGpu({ text, voice, speed }) {
  return request({ type: "kokoro-generate", text, voice, speed }, 60000);
}

export function cancelKokoroWebGpu() {
  if (!win || win.isDestroyed()) return;
  win.webContents.send("flip:stt", { type: "kokoro-cancel" });
}

export function cancelAmbientWhisper() {
  if (!win || win.isDestroyed()) return;
  win.webContents.send("flip:stt", { type: "whisper-cancel" });
}

export function transcribeWebGpu(samples, model, options, onSent, { confirm = false } = {}) {
  return request({
    type: "transcribe",
    samples,
    model,
    options,
    confirm,
  }, 60000, onSent);
}

export function closeSttWindow() {
  probed = null;
  if (win && !win.isDestroyed()) win.destroy();
  win = null;
  ipcMain.removeListener("flip:stt-reply", onReply);
}
