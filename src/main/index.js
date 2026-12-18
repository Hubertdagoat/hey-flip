/**
 * Electron starts here.
 *
 *   1. Read settings.json and the .env API key.
 *   2. Flash a number on every monitor.
 *   3. Show Flip.
 *   4. Start the mic and the background snapshots.
 *
 * The question pipeline lives in src/logic/ask-flow.js.
 * Version 2 ideas live in docs/V2.md and src/v2/stubs.js.
 */

import fs from "node:fs/promises";
import dotenv from "dotenv";
import { app } from "electron";
import { ENV_PATH, RECORDINGS, RECYCLE, TTS_DIR, SAVED, SAVED_RECORDINGS, KEPT_AUDIO, KEPT_CHATS, KEPT_SHOTS, MODELS } from "./paths.js";
import { loadSettings } from "./settings-file.js";
import { installPermissions } from "./permissions.js";
import { handleSecondInstance } from "../logic/second-instance.js";
import { startSession } from "./app-session.js";
import { log, setLogLevel } from "./log.js";

dotenv.config({ path: ENV_PATH });

const initial = loadSettings();
setLogLevel(initial.logLevel);
if (!initial.graphics.disableHardwareAcceleration) {
  // WebGPU is how Kokoro and Whisper use the graphics card.
  app.commandLine.appendSwitch("enable-unsafe-webgpu");
}
if (initial.graphics.disableHardwareAcceleration) {
  // Must happen before the app is ready. Fixes a black box instead of
  // a see-through window on some PCs. Flip uses a bit more CPU when this is on.
  app.disableHardwareAcceleration();
}

app.setName("Flip");
app.setAppUserModelId("com.flip.desktop");

let quitting = false;
let finishingRecording = false;
let session = null;

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => handleSecondInstance(session));
  app.on("window-all-closed", () => {
    // Closing the settings window should not quit Flip. The tray does that.
    // The Qwen process still stops if every window is gone.
    session?.stopVoice?.();
  });
  app.on("will-quit", () => session?.stopVoice?.());
  app.on("before-quit", (event) => {
    if (session?.isRecording?.() && !finishingRecording) {
      event.preventDefault();
      finishingRecording = true;
      quitting = true;
      session.finalizeRecording().finally(() => {
        session.cleanup();
        app.quit();
      });
      return;
    }
    quitting = true;
    session?.cleanup();
  });

  app.whenReady().then(async () => {
    await fs.mkdir(RECORDINGS, { recursive: true });
    await fs.mkdir(RECYCLE, { recursive: true });
    await fs.mkdir(TTS_DIR, { recursive: true });
    await fs.mkdir(MODELS, { recursive: true });
    await fs.mkdir(SAVED, { recursive: true });
    await fs.mkdir(SAVED_RECORDINGS, { recursive: true });
    await fs.mkdir(KEPT_AUDIO, { recursive: true });
    await fs.mkdir(KEPT_CHATS, { recursive: true });
    await fs.mkdir(KEPT_SHOTS, { recursive: true });
    installPermissions();
    log("info", "Starting Flip.");
    session = await startSession({
      isQuitting: () => quitting,
      onQuit: () => app.quit(),
    });
  }).catch((error) => {
    log("error", error.stack || error.message);
    app.quit();
  });
}

process.on("uncaughtException", (error) => {
  log("error", error.stack || error.message);
});
process.on("unhandledRejection", (error) => {
  const message = error && error.stack ? error.stack : String(error);
  log("error", message);
});
