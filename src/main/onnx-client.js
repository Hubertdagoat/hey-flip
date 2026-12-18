/**
 * Starts the ONNX helper and restarts it if the native runtime aborts.
 * Kokoro's load is sent first. Whisper's load is sent after that message,
 * and the helper still runs them one at a time.
 */

import path from "node:path";
import { fileURLToPath } from "node:url";
import { app, utilityProcess } from "electron";
import { onnxHelperCwd } from "../logic/app-paths.js";
import { log } from "./log.js";

const hostPath = path.join(path.dirname(fileURLToPath(import.meta.url)), "onnx-host.js");
const MAX_RESTARTS = 3;

let child = null;
let spawned = false;
let generation = 0;
let disposed = false;
let restarts = 0;
let lastKokoro = null;
let lastWhisper = null;
const owners = new Set();
const listeners = new Set();
const mailbox = [];

function failListeners(message) {
  const note = { type: "reset", message };
  for (const listener of listeners) listener(note);
}

function sendNow(proc, message) {
  if (message.type === "kokoro-load") lastKokoro = message;
  if (message.type === "whisper-load") lastWhisper = message;
  proc.postMessage(message);
}

function replay(proc) {
  const rest = mailbox.splice(0, mailbox.length).filter((item) => (
    item.type !== "kokoro-load" && item.type !== "whisper-load"
  ));
  if (lastKokoro) sendNow(proc, lastKokoro);
  if (lastWhisper) sendNow(proc, lastWhisper);
  for (const message of rest) sendNow(proc, message);
}

function spawn() {
  const mine = ++generation;
  spawned = false;
  const proc = utilityProcess.fork(hostPath, [], {
    serviceName: "flip-onnx",
    cwd: onnxHelperCwd({ appPath: app.getAppPath(), resourcesPath: process.resourcesPath }),
    stdio: "pipe",
  });
  child = proc;
  let helperOutput = "";
  const keepOutput = (chunk) => {
    helperOutput = (helperOutput + chunk.toString()).slice(-1200);
  };
  proc.stderr?.on("data", keepOutput);
  proc.stdout?.on("data", keepOutput);
  proc.on("spawn", () => {
    if (mine !== generation) return;
    spawned = true;
    replay(proc);
  });
  proc.on("message", (message) => {
    if (mine !== generation) return;
    if (message?.type === "kokoro-ready") restarts = 0;
    for (const listener of listeners) listener(message);
  });
  proc.on("error", (type, location) => {
    if (mine !== generation) return;
    log("error", `ONNX process ${type} at ${location}. Flip is still open.`);
  });
  proc.on("exit", (code) => {
    if (disposed || mine !== generation) return;
    log("error", `ONNX process exited (${code}). Restarting it. Kokoro and Whisper load one at a time.`);
    if (code !== 0 && helperOutput.trim()) {
      log("error", "ONNX process output: " + helperOutput.trim().replace(/\s+/g, " ").slice(-600));
    }
    child = null;
    spawned = false;
    mailbox.length = 0;
    failListeners(`ONNX process exited (${code}). Restarting.`);
    if (restarts >= MAX_RESTARTS) {
      const reason = "ONNX process crashed too many times. Hearing and Kokoro stay on their fallbacks until you restart Flip.";
      log("error", reason);
      for (const listener of listeners) {
        listener({ type: "error", op: "kokoro-load", message: reason });
        listener({ type: "error", op: "whisper-load", id: lastWhisper?.id, message: reason });
      }
      return;
    }
    restarts += 1;
    spawn();
  });
}

function ensureChild() {
  if (disposed) return;
  if (!child) spawn();
}

export function retainOnnx(owner) {
  owners.add(owner);
  ensureChild();
}

export function releaseOnnx(owner) {
  owners.delete(owner);
  if (owners.size > 0) return;
  disposed = true;
  const proc = child;
  child = null;
  proc?.kill();
}

export function onOnnxMessage(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function postOnnx(message) {
  ensureChild();
  if (message.type === "kokoro-load") lastKokoro = message;
  if (message.type === "whisper-load") lastWhisper = message;
  if (!child || !spawned) {
    mailbox.push(message);
    return;
  }
  child.postMessage(message);
}
