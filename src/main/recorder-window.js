/**
 * A hidden window that owns the microphone.
 *
 * One getUserMedia stream feeds two things:
 *   - 30 second WAV chunks for the background archive
 *   - the question you just asked, with silence detection
 *
 * backgroundThrottling is off so Chromium keeps the mic alive while the
 * window is hidden. Node is disabled. The page imports the tested VAD
 * module, which is why sandbox is off (same reason as the character window).
 */

import path from "node:path";
import { BrowserWindow } from "electron";
import { ROOT } from "./paths.js";
import { harden } from "./util.js";
import { log } from "./log.js";

export function createRecorderWindow() {
  const win = new BrowserWindow({
    show: false,
    width: 320,
    height: 180,
    skipTaskbar: true,
    focusable: false,
    title: "Flip recorder",
    webPreferences: {
      preload: path.join(ROOT, "src/preload/recorder.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false,
    },
  });

  harden(win);
  win.webContents.on("did-fail-load", (_event, code, description) => {
    log("error", `Recorder window failed to load (${code} ${description}).`);
  });
  win.loadFile(path.join(ROOT, "src/renderer/recorder/index.html"));
  return win;
}
