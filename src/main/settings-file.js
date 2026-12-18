/**
 * Read and write settings.json.
 *
 * The file is re-read when it changes, so you can edit it in Cursor and
 * ask Flip again without restarting. Speech-engine changes are the
 * exception: quit and run npm start again so the model reloads.
 */

import fs from "node:fs";
import { ensureParentDir } from "../logic/app-paths.js";
import { mergeSettings, validateFormPatch, DEFAULT_SETTINGS } from "../logic/settings.js";
import { DATA, SETTINGS_PATH, WINDOW_POSITION_PATH } from "./paths.js";
import { log } from "./log.js";

let cache = null;
let mtime = -1;
let lastWarning = "";

function assign(target, partial) {
  for (const [key, value] of Object.entries(partial)) {
    const child = target[key];
    if (
      value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      child &&
      typeof child === "object" &&
      !Array.isArray(child)
    ) {
      assign(child, value);
    } else {
      target[key] = value;
    }
  }
}

function readWindowPosition() {
  try {
    const raw = JSON.parse(fs.readFileSync(WINDOW_POSITION_PATH, "utf8"));
    if (raw && Number.isFinite(raw.x) && Number.isFinite(raw.y)) {
      const position = { x: Math.round(raw.x), y: Math.round(raw.y) };
      if (Number.isFinite(raw.anchorX) && Number.isFinite(raw.anchorY)) {
        position.anchorX = Math.round(raw.anchorX);
        position.anchorY = Math.round(raw.anchorY);
      }
      return position;
    }
  } catch {
    // No saved position yet.
  }
  return null;
}

function writeWindowPosition(position) {
  fs.mkdirSync(DATA, { recursive: true });
  if (!position) {
    fs.rmSync(WINDOW_POSITION_PATH, { force: true });
    return;
  }
  const saved = { x: Math.round(position.x), y: Math.round(position.y) };
  if (Number.isFinite(position.anchorX) && Number.isFinite(position.anchorY)) {
    saved.anchorX = Math.round(position.anchorX);
    saved.anchorY = Math.round(position.anchorY);
  }
  fs.writeFileSync(WINDOW_POSITION_PATH, `${JSON.stringify(saved)}\n`);
}

function write(settings) {
  // Drag coordinates live under local app data, not in the project folder.
  const onDisk = { ...settings, windowPosition: null };
  ensureParentDir(SETTINGS_PATH);
  fs.writeFileSync(SETTINGS_PATH, `${JSON.stringify(onDisk, null, 2)}\n`);
  mtime = fs.statSync(SETTINGS_PATH).mtimeMs;
  cache = settings;
}

/** First launch, including a packaged Flip.exe with no settings file yet. */
export function createDefaultSettings(settingsPath = SETTINGS_PATH) {
  const settings = mergeSettings(DEFAULT_SETTINGS).settings;
  const onDisk = { ...settings, windowPosition: null };
  ensureParentDir(settingsPath);
  fs.writeFileSync(settingsPath, `${JSON.stringify(onDisk, null, 2)}\n`);
  if (pathSame(settingsPath, SETTINGS_PATH)) {
    mtime = fs.statSync(SETTINGS_PATH).mtimeMs;
    cache = settings;
  }
  return settings;
}

function pathSame(left, right) {
  return String(left) === String(right);
}

function applyWindowPosition(settings, fromFile) {
  const sidecar = readWindowPosition();
  if (sidecar) {
    settings.windowPosition = sidecar;
    return settings;
  }
  if (fromFile && Number.isFinite(fromFile.x) && Number.isFinite(fromFile.y)) {
    const position = { x: Math.round(fromFile.x), y: Math.round(fromFile.y) };
    writeWindowPosition(position);
    settings.windowPosition = position;
  }
  return settings;
}

export function loadSettings() {
  let source = {};
  try {
    if (!fs.existsSync(SETTINGS_PATH)) {
      return createDefaultSettings(SETTINGS_PATH);
    }
    source = JSON.parse(fs.readFileSync(SETTINGS_PATH, "utf8"));
    mtime = fs.statSync(SETTINGS_PATH).mtimeMs;
  } catch (error) {
    log("error", `Could not read settings.json (${error.message}). Using the last good settings.`);
    if (cache) return cache;
    source = {};
  }

  const merged = mergeSettings(source);
  const warningText = merged.warnings.join("|");
  if (warningText !== lastWarning) {
    lastWarning = warningText;
    for (const warning of merged.warnings) log("warn", warning);
  }
  cache = applyWindowPosition(merged.settings, source.windowPosition);
  return cache;
}

export function getSettings() {
  try {
    const stat = fs.statSync(SETTINGS_PATH);
    if (!cache || stat.mtimeMs !== mtime) return loadSettings();
  } catch {
    if (!cache) return loadSettings();
  }
  return cache;
}

export function updateSettings(partial) {
  if (Object.keys(partial).length === 1 && Object.prototype.hasOwnProperty.call(partial, "windowPosition")) {
    writeWindowPosition(partial.windowPosition);
    const current = getSettings();
    current.windowPosition = partial.windowPosition;
    cache = current;
    return current;
  }
  const next = JSON.parse(JSON.stringify(getSettings()));
  assign(next, partial);
  const position = next.windowPosition;
  const merged = mergeSettings(next);
  merged.settings.windowPosition = position;
  write(merged.settings);
  return merged.settings;
}

export function saveForm(patch) {
  const previous = getSettings();
  const checked = validateFormPatch(patch);
  if (!checked.ok) return checked;
  // Drag position stays unless they actually picked a different monitor.
  if (checked.patch.characterMonitor === previous.characterMonitor) {
    delete checked.patch.windowPosition;
  }
  const next = JSON.parse(JSON.stringify(previous));
  assign(next, checked.patch);
  const merged = mergeSettings(next);
  write(merged.settings);
  return { ok: true, errors: [], settings: merged.settings };
}
