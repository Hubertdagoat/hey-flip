/**
 * The folder the Flip menu opens keeps three kinds of files for 48 hours:
 * question and mic audio, one chat file per ask, and the JPEG sent to Claude.
 * The sweep deletes only files inside those three folders. A name that
 * starts with "." is a half-written file and is left alone.
 */

import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { encodeWavPcm16 } from "./audio.js";

export const KEPT_DIR_NAMES = ["audio", "chats", "screenshots"];
export const DEFAULT_MAX_AGE_MS = 48 * 60 * 60 * 1000;

export function keptStamp(date = new Date()) {
  const pad = (value, width = 2) => String(value).padStart(width, "0");
  const clock = [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
    "T",
    pad(date.getHours()),
    pad(date.getMinutes()),
    pad(date.getSeconds()),
    pad(date.getMilliseconds(), 3),
  ].join("");
  return `${clock}-${crypto.randomBytes(2).toString("hex")}`;
}

/** Strict: a file exactly maxAgeMs old stays. Dotfiles stay. */
export function planKeptDelete(files, now, maxAgeMs = DEFAULT_MAX_AGE_MS) {
  const age = Number(maxAgeMs);
  return (files || []).filter((file) => {
    const name = String(file?.name || "");
    if (!name || name.startsWith(".")) return false;
    const born = Number(file.mtimeMs);
    return Number.isFinite(born) && now - born > age;
  }).map((file) => file.name);
}

function imageBytes(image) {
  if (!image) return null;
  if (image.jpeg && image.jpeg.length) return Buffer.from(image.jpeg);
  if (typeof image.data === "string" && image.data) {
    const decoded = Buffer.from(image.data, "base64");
    if (decoded.length) return decoded;
  }
  return null;
}

export async function writeKeptFile(dir, name, bytes) {
  if (!name || name.startsWith(".") || name.includes("/") || name.includes("\\") || name.includes("..")) {
    throw new Error("Refusing to write outside the kept folder.");
  }
  await fs.mkdir(dir, { recursive: true });
  const finalPath = path.join(dir, name);
  const partial = path.join(dir, `.${name}.partial`);
  await fs.writeFile(partial, bytes);
  await fs.rename(partial, finalPath);
  return finalPath;
}

export async function saveKeptAsk({
  root,
  stamp,
  at = Date.now(),
  mode = "fast",
  question = "",
  answer = "",
  costUsd = null,
  image = null,
  pcm = null,
  sampleRate = 16000,
} = {}) {
  const id = stamp || keptStamp(new Date(at));
  const bytes = imageBytes(image);
  const shotName = bytes ? `${id}.jpg` : "";
  const audioName = pcm?.length && Number(sampleRate) > 0 ? `ask-${id}.wav` : "";
  if (shotName) await writeKeptFile(path.join(root, "screenshots"), shotName, bytes);
  if (audioName) await writeKeptFile(path.join(root, "audio"), audioName, encodeWavPcm16(pcm, sampleRate));
  const usd = Number(costUsd);
  const record = {
    at,
    time: new Date(at).toISOString(),
    mode: mode === "hard" ? "hard" : "fast",
    question: String(question || ""),
    answer: String(answer || ""),
    costUsd: Number.isFinite(usd) ? usd : null,
    screenshot: shotName ? `screenshots/${shotName}` : "",
    audio: audioName ? `audio/${audioName}` : "",
  };
  await writeKeptFile(path.join(root, "chats"), `${id}.json`, Buffer.from(`${JSON.stringify(record, null, 2)}\n`));
  return record;
}

async function listKeptFiles(dir) {
  let names = [];
  try {
    names = await fs.readdir(dir);
  } catch (error) {
    if (error && error.code === "ENOENT") return [];
    throw error;
  }
  const files = [];
  for (const name of names) {
    if (name.startsWith(".")) continue;
    const full = path.resolve(dir, name);
    if (path.dirname(full) !== path.resolve(dir)) continue;
    const info = await fs.stat(full);
    if (!info.isFile()) continue;
    files.push({ name, mtimeMs: info.mtimeMs, full });
  }
  return files;
}

/** Delete aged files in audio/, chats/, and screenshots/ only. */
export async function sweepKeptFolders({ root, now = Date.now(), maxAgeMs = DEFAULT_MAX_AGE_MS } = {}) {
  const deleted = [];
  const base = path.resolve(root);
  for (const folder of KEPT_DIR_NAMES) {
    const dir = path.resolve(base, folder);
    if (path.dirname(dir) !== base) continue;
    const doomed = new Set(planKeptDelete(await listKeptFiles(dir), now, maxAgeMs));
    for (const name of doomed) {
      await fs.unlink(path.join(dir, name));
      deleted.push(path.join(folder, name));
    }
  }
  return { deleted };
}
