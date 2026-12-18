/**
 * Writes a line to the terminal and to data/flip.log.
 * Questions are logged. Screenshots and the API key are not.
 */

import fs from "node:fs";
import path from "node:path";
import { logLevelAllows } from "../logic/log-level.js";
import { LOG_PATH } from "./paths.js";

let configuredLevel = "info";

export function setLogLevel(level) {
  const name = String(level || "info").trim().toLowerCase();
  configuredLevel = ["error", "warn", "info", "debug"].includes(name) ? name : "info";
}

export function log(level, message) {
  if (!logLevelAllows(level, configuredLevel)) return;
  const line = `${new Date().toISOString()} ${level} ${message}`;
  if (level === "error" || level === "warn") console.error(line);
  else console.log(line);
  try {
    fs.mkdirSync(path.dirname(LOG_PATH), { recursive: true });
    fs.appendFileSync(LOG_PATH, `${line}\n`);
  } catch {
    // The terminal line is enough if the disk write fails.
  }
}
