/**
 * Delete kept audio, chats, and screenshots older than retention.maxAgeHours
 * (48 by default). The first sweep runs at startup, then every 15 minutes.
 * Nothing outside those three folders is touched.
 */

import { sweepKeptFolders, DEFAULT_MAX_AGE_MS } from "../logic/kept-folder.js";
import { getSettings } from "./settings-file.js";
import { SAVED } from "./paths.js";
import { log } from "./log.js";

const SWEEP_MS = 15 * 60 * 1000;

export function startRetentionLoop() {
  let timer = null;
  let stopped = false;

  const run = async () => {
    if (stopped) return;
    try {
      const hours = Number(getSettings().retention?.maxAgeHours);
      const maxAgeMs = Number.isFinite(hours) && hours > 0 ? hours * 60 * 60 * 1000 : DEFAULT_MAX_AGE_MS;
      const summary = await sweepKeptFolders({ root: SAVED, now: Date.now(), maxAgeMs });
      if (summary.deleted.length) {
        log("info", `Retention deleted ${summary.deleted.length} file(s) older than ${hours || 48}h.`);
      }
    } catch (error) {
      log("error", `Retention failed: ${error.message}`);
    }
    if (!stopped) timer = setTimeout(run, SWEEP_MS);
  };

  run();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
