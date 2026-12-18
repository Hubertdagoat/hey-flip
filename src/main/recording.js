/**
 * Write background snapshots and mic chunks under %LOCALAPPDATA%\Flip\data\recordings.
 * Files are renamed into place only after the bytes are fully written,
 * so a sweep never moves a half-saved file. Names starting with "." are
 * ignored by the retention sweep (the ".partial" temp files).
 */

import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { screen } from "electron";
import { captureMonitors } from "./capture.js";
import { rememberFile } from "../logic/retention-store.js";
import { filterSkippedMonitors, sortDisplays } from "../logic/monitors.js";
import { visibleMonitors } from "../logic/monitor-choices.js";
import { encodeWavPcm16 } from "../logic/audio.js";
import { writeKeptFile } from "../logic/kept-folder.js";
import { INDEX_PATH, KEPT_AUDIO, RECORDINGS } from "./paths.js";

export function uniqueStamp(date = new Date()) {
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

async function writeActive(name, bytes) {
  await fs.mkdir(RECORDINGS, { recursive: true });
  const finalPath = path.join(RECORDINGS, name);
  const partial = path.join(RECORDINGS, `.${name}.partial`);
  await fs.writeFile(partial, bytes);
  await fs.rename(partial, finalPath);
  await rememberFile(INDEX_PATH, { name, createdAt: Date.now() });
}

export async function saveSnapshots(settings) {
  const spoken = visibleMonitors(sortDisplays(screen.getAllDisplays()), settings?.hiddenMonitorIds);
  const chosen = filterSkippedMonitors(spoken, settings?.recorder?.skipMonitors);
  const images = await captureMonitors(chosen, {
    maxLongEdge: settings.recorder.maxLongEdge,
    jpegQuality: settings.recorder.jpegQuality,
  });
  const stamp = uniqueStamp();
  let saved = 0;
  for (const image of images) {
    if (!image.jpeg) continue;
    await writeActive(`shot-${stamp}-m${image.monitor}.jpg`, image.jpeg);
    saved += 1;
  }
  return saved;
}

/** `samples` is 16-bit mono PCM. Chunks under half a second are dropped. */
export async function saveAudioChunk(samples, sampleRate) {
  if (!samples || samples.length < sampleRate / 2) return false;
  const wav = encodeWavPcm16(samples, sampleRate);
  await writeKeptFile(KEPT_AUDIO, `mic-${uniqueStamp()}.wav`, wav);
  return true;
}
