/**
 * Where Flip keeps files. Dev stays in the project folder. A packaged
 * Flip.exe cannot write inside app.asar, so settings and .env move next
 * to the data folder. External programs read copies under app.asar.unpacked.
 */

import fs from "node:fs";
import path from "node:path";

export function unpackedPath(filePath) {
  return String(filePath || "").replace(/app\.asar(?=[\\/]|$)/g, "app.asar.unpacked");
}

/** True for an asar root or a Flip.exe that is not the Electron dev shell. */
export function isPackagedApp({ root = "", defaultApp, execPath = "" } = {}) {
  const text = String(root).replace(/\\/g, "/");
  if (/(^|\/)app\.asar($|\/)/.test(text)) return true;
  if (defaultApp === true) return false;
  const exe = String(execPath).replace(/\\/g, "/");
  if (defaultApp === false && /\/Flip\.exe$/i.test(exe)) return true;
  return false;
}

export function resolveAppPaths({ root, env = {}, defaultApp, execPath = "" } = {}) {
  const packaged = isPackagedApp({ root, defaultApp, execPath });
  const data = env.FLIP_DATA_DIR
    || (env.LOCALAPPDATA ? path.join(env.LOCALAPPDATA, "Flip", "data") : path.join(root, "data"));
  const configDir = env.FLIP_CONFIG_DIR || (packaged ? path.dirname(data) : root);
  const saved = env.FLIP_SAVED_DIR
    || (env.LOCALAPPDATA ? path.join(env.LOCALAPPDATA, "Flip", "Saved") : path.join(path.dirname(data), "Saved"));
  const assets = packaged ? unpackedPath(path.join(root, "assets")) : path.join(root, "assets");
  return {
    packaged,
    ROOT: root,
    CONFIG_DIR: configDir,
    DATA: data,
    SAVED: saved,
    ASSETS: assets,
    SETTINGS_PATH: path.join(configDir, "settings.json"),
    ENV_PATH: path.join(configDir, ".env"),
    SAVED_RECORDINGS: path.join(saved, "Recordings"),
    KEPT_AUDIO: path.join(saved, "audio"),
    KEPT_CHATS: path.join(saved, "chats"),
    KEPT_SHOTS: path.join(saved, "screenshots"),
    HISTORY_JSON: path.join(data, "question-history.json"),
    HISTORY_MD: path.join(saved, "Question history.md"),
    WINDOW_POSITION_PATH: path.join(data, "window-position.json"),
    RECORDINGS: path.join(data, "recordings"),
    RECYCLE: path.join(data, "recycle"),
    INDEX_PATH: path.join(data, "retention-index.json"),
    LOG_PATH: path.join(data, "flip.log"),
    COSTS_PATH: path.join(data, "costs.json"),
    TTS_DIR: path.join(data, "tmp"),
    MODELS: path.join(data, "models"),
  };
}

/**
 * Working folder for the ONNX helper process. A packaged app's path is
 * the app.asar file, and a process cannot start in a file, so the helper
 * exits at once. Use the resources folder beside app.asar instead.
 */
export function onnxHelperCwd({ appPath = "", resourcesPath = "" } = {}) {
  const text = String(appPath || "");
  if (/\.asar$/i.test(text)) {
    return resourcesPath || text.replace(/[\\/][^\\/]+$/, "");
  }
  return text;
}

export function ensureParentDir(filePath) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
}
