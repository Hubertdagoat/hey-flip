/**
 * Folders Flip uses. Paths are absolute so the app works no matter which
 * directory you launched it from.
 *
 * Captures, recordings, the speech models, and the log stay out of the
 * project folder. On Windows those files go under %LOCALAPPDATA%\Flip.
 * Set FLIP_DATA_DIR, FLIP_SAVED_DIR, or FLIP_CONFIG_DIR to override.
 * Dev keeps settings.json and .env in the project. Flip.exe keeps them
 * in %LOCALAPPDATA%\Flip because app.asar is read-only.
 */

import path from "node:path";
import { fileURLToPath } from "node:url";
import { resolveAppPaths, unpackedPath } from "../logic/app-paths.js";

const here = path.dirname(fileURLToPath(import.meta.url));

export const ROOT = path.resolve(here, "../..");

const resolved = resolveAppPaths({
  root: ROOT,
  env: process.env,
  defaultApp: process.defaultApp,
  execPath: process.execPath,
});

export const PACKAGED = resolved.packaged;
export const CONFIG_DIR = resolved.CONFIG_DIR;
export const ASSETS = resolved.ASSETS;
export const DATA = resolved.DATA;
export const SAVED = resolved.SAVED;
export const SAVED_RECORDINGS = resolved.SAVED_RECORDINGS;
export const KEPT_AUDIO = resolved.KEPT_AUDIO;
export const KEPT_CHATS = resolved.KEPT_CHATS;
export const KEPT_SHOTS = resolved.KEPT_SHOTS;
export const HISTORY_JSON = resolved.HISTORY_JSON;
export const HISTORY_MD = resolved.HISTORY_MD;
export const WINDOW_POSITION_PATH = resolved.WINDOW_POSITION_PATH;
export const RECORDINGS = resolved.RECORDINGS;
export const RECYCLE = resolved.RECYCLE;
export const INDEX_PATH = resolved.INDEX_PATH;
export const SETTINGS_PATH = resolved.SETTINGS_PATH;
export const ENV_PATH = resolved.ENV_PATH;
export const LOG_PATH = resolved.LOG_PATH;
export const COSTS_PATH = resolved.COSTS_PATH;
export const TTS_DIR = resolved.TTS_DIR;
export const MODELS = resolved.MODELS;
export { unpackedPath };

export const SPEAK_SCRIPT = unpackedPath(path.join(here, "speak.ps1"));
