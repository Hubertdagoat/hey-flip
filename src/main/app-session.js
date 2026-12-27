/**
 * Wires the windows, the tray, the question flow, and the background loop.
 * index.js only handles process startup. This file is the running app.
 */

import fs from "node:fs/promises";
import fsSync from "node:fs";
import path from "node:path";
import { app, clipboard, ipcMain, screen, shell, desktopCapturer, session } from "electron";
import { createAskFlow } from "../logic/ask-flow.js";
import { spokenAskError } from "../logic/claude-messages.js";
import {
  sortDisplays,
  chooseStartPosition,
  clampPosition,
  clampDropToSpider,
  commitSize,
  boundsWrites,
  FLIP_PAGE,
  placeAtAnchor,
  dragPosition,
  pageSizeLock,
  spiderPoint,
  bottomRightOf,
  primaryDisplay,
  describeDisplays,
  formatMonitorList,
  numberForDisplay,
} from "../logic/monitors.js";
import { QUESTION_LONG_EDGE, pickWarmShot } from "../logic/capture-size.js";
import { asInt16, intRangeToPcm16, pcm16ToFloat32 } from "../logic/audio.js";
import { getSettings, updateSettings, saveForm } from "./settings-file.js";
import { createCharacterWindow, CHARACTER_SIZE } from "./character-window.js";
import { PIN_GAP_MS, PIN_QUIET_MS, TOPMOST_CHECK_MS, TOPMOST_LEVEL, acceptViewport, frameDrift, frameLog, pinAction, topmostAllowsToggle, topmostLog, topmostPlan } from "../logic/topmost.js";
import { createRecorderWindow } from "./recorder-window.js";
import { flashMonitors } from "./flash.js";
import { identifyMonitors } from "./identify-monitors.js";
import { hiddenIdsFromChoices, numberDisplays, visibleMonitors } from "../logic/monitor-choices.js";
import { hideSettingsWindow, openSettingsWindow } from "./settings-window.js";
import { createTray } from "./tray.js";
import { captureMonitors } from "./capture.js";
import { restoreAfterCapture, suspendForCapture } from "../logic/capture-chrome.js";
import { saveSnapshots, saveAudioChunk } from "./recording.js";
import { shouldTakeBackgroundShots } from "../logic/archive.js";
import {
  DISMISS_MAX_MS,
  DISMISS_SILENCE_MS,
  voiceDismissAction,
  voiceDismissActive,
  voiceDismissClipLog,
  dismissListeners,
  dismissOwwActive,
  clipLevels,
  echoCoversHit,
  owwDismissVerdict,
} from "../logic/voice-dismiss.js";
import { WHISPER_DISMISS_PROMPT } from "../logic/stt-plan.js";
import { transcribePcm, prewarmSpeech, disposeSpeech, preemptRollingWhisper } from "./transcribe.js";
import { askModel } from "./ask-model.js";
import { grokCostUsd } from "../logic/grok-messages.js";
import { resolveClaudeModel, resolveGrokModel, resolveQaProvider } from "../logic/qa-provider.js";
import { createTts } from "./tts.js";
import { createQwenSidecar } from "./qwen-sidecar.js";
import { startRetentionLoop } from "./retention-loop.js";
import { ENV_PATH, KEPT_AUDIO, KEPT_CHATS, KEPT_SHOTS, RECYCLE, SAVED, SAVED_RECORDINGS } from "./paths.js";
import { saveKeptAsk } from "../logic/kept-folder.js";
import { allowedWhilePaused } from "../logic/modes.js";
import { recordingFilename } from "../logic/recording-name.js";
import { recordQuestion, pruneStoredHistory } from "./history-store.js";
import { recordAsk, recordUsage, todayCost } from "./cost-store.js";
import { formatCostUsd, formatTrayCost } from "../logic/cost.js";
import { resolveAskModel } from "../logic/model-pick.js";
import {
  clipTranscript,
  decideWake,
  enqueueWakeClip,
  allowBargeIn,
  listeningShownLine,
  owwFireAction,
  owwWakeVerdict,
  wakeEnergyOk,
  WAKE_CONFIRM_MS,
  WAKE_CONFIRM_AUDIO_MS,
  QUESTION_END_SILENCE_MS,
  wakeQuestionDecision,
  WAKE_QUESTION_WAIT_MS,
  WAKE_QUEUE_MAX,
  whisperClosedClipUi,
  whisperPeekAction,
  WHISPER_WAKE_MAX_MS,
  wakeSpotting,
} from "../logic/wake.js";
import {
  createOwwSession,
  createOwwWakeMachine,
  createScorePatience,
  createSampleRing,
  OWW_FRAME_SAMPLES,
  resolveWakeEngine,
  wakeListeners,
} from "../logic/openwakeword.js";
import { loadOpenWakeWord, scoreDismissHead, scoreWakeFrame } from "./oww-runtime.js";
import { loginItemOptions } from "../logic/login-item.js";
import { ensureParentDir } from "../logic/app-paths.js";
import { buildDiscordQaEmbed, sendDiscordQaWebhook, sendDiscordWebhookTest } from "../logic/discord-webhook.js";
import { envValue, mergeEnvText, startupEnvChanges, startupPublicState } from "../logic/env-file.js";
import { audioDeviceSavePatch } from "../logic/audio-devices.js";
import { apiKeyPageUrl, startupControlPlan, startupSettingsPatch } from "../logic/startup-window.js";
import { log, setLogLevel } from "./log.js";
import { delay, withTimeout } from "./util.js";

const MAX_PCM_SAMPLES = 16000 * 120;

export async function startSession({ isQuitting, onQuit }) {
  let manualPause = false;
  let askModel = null;
  let askAutoRoute = false;
  let costTimer = null;
  let listening = false;
  let phase = "idle";
  let wakeQueue = [];
  let wakeDraining = false;
  let wakePeeking = false;
  let whisperEpoch = 0;
  let wakeCarry = "";
  let wakeCarryWoke = false;
  let wakeEngine = "whisper";
  let owwLoaded = null;
  let owwSession = null;
  let owwScoring = false;
  let micEchoCancel = false;
  let wakeListenOpen = false;
  let wakeMode = "fast";
  let wakeTriggeredAt = 0;
  let wakeQuestionUntil = 0;
  let listenGeneration = 0;
  let wakeClipUi = false;
  let placeholderUi = false;
  let lastUi = { state: "idle", text: "" };
  let owwRunning = false;
  const wakeMachine = createOwwWakeMachine();
  let archiveOn = false;
  let dismissEpoch = 0;
  let dismissWasArmed = false;
  let dismissOwwGates = null;
  let dismissConfirming = false;
  let dismissMicArmed = false;
  let dismissMic = createSampleRing(16000);
  let wakeMic = createSampleRing(Math.round((16000 * WAKE_CONFIRM_AUDIO_MS) / 1000));
  let wakeConfirmEpoch = 0;
  let wakeConfirming = false;
  let emptyShotsWarned = false;
  let loopError = "";
  let captureInFlight = null;
  let stopped = false;
  let cleaned = false;
  let loopTimer = null;
  let stopRetention = () => {};
  let logicalSize = { width: CHARACTER_SIZE.width, height: CHARACTER_SIZE.height };
  // Spider bottom-center in screen DIP. The window moves around this.
  let anchor = null;
  let lastBounds = null;
  const savedPosition = getSettings().windowPosition;
  let positionPersisted = Boolean(savedPosition && Number.isFinite(savedPosition.x));
  if (savedPosition && Number.isFinite(savedPosition.anchorX) && Number.isFinite(savedPosition.anchorY)) {
    anchor = { x: savedPosition.anchorX, y: savedPosition.anchorY };
  }
  let drag = null;
  let dragTimer = null;
  let enforcingSize = false;
  let flipPaused = false;
  let screenRecording = false;
  let recordingPath = "";
  let recordingStopped = null;

  const character = createCharacterWindow({ isQuitting });
  const win = character.win;
  let topmostTimer = null;
  let bubbleOpen = false;
  let capturing = false;
  let warmCapture = null;
  let mousePassed = true;
  let dragQuietUntil = 0;
  let lastPinAt = 0;

  function suspendTopmost() {
    capturing = true;
    if (win.isDestroyed()) return false;
    // Click-through and topmost make getSources take about 4 seconds.
    // Drop those for the call only. Content protection stays off so Flip
    // does not blink out of OBS or Discord. The JPEG masks his window.
    const dropped = suspendForCapture(win);
    pinFrame("capture-off", { always: true });
    return dropped;
  }

  function restoreTopmost() {
    if (!win.isDestroyed()) {
      restoreAfterCapture(win, { mousePassed, level: TOPMOST_LEVEL });
    }
    capturing = false;
    pinFrame("capture-on", { always: true });
  }

  function flipWindow() {
    if (win.isDestroyed()) return null;
    return { bounds: win.getBounds() };
  }

  function questionCaptureOptions() {
    return {
      includeBase64: true,
      suspendTopmost,
      restoreTopmost,
      flipWindow,
    };
  }

  function beginWarmCapture() {
    const numbered = visibleMonitors(sortDisplays(screen.getAllDisplays()), getSettings().hiddenMonitorIds);
    const settings = getSettings();
    const at = Date.now();
    const job = captureMonitors(numbered, {
      maxLongEdge: QUESTION_LONG_EDGE,
      jpegQuality: settings.capture?.jpegQuality,
    }, questionCaptureOptions());
    warmCapture = { job, at };
    job.catch(() => {});
  }

  function dragQuiet() {
    return Boolean(drag) || Date.now() < dragQuietUntil;
  }

  function holdTopmost(reason, { force = false } = {}) {
    if (win.isDestroyed() || capturing || dragQuiet() || !win.isVisible()) return;
    const plan = topmostPlan({
      reported: win.isAlwaysOnTop(),
      force: Boolean(force) && topmostAllowsToggle(reason, { capturing }),
    });
    for (const step of plan.steps) {
      if (step.on) win.setAlwaysOnTop(true, step.level || TOPMOST_LEVEL);
      else win.setAlwaysOnTop(false);
    }
    if (plan.restore) log("info", topmostLog(reason));
    if (plan.steps.length) pinFrame(reason, { always: true });
  }

  function watchTopmost() {
    if (stopped || win.isDestroyed()) return;
    if (win.isVisible()) holdTopmost("check");
    topmostTimer = setTimeout(watchTopmost, TOPMOST_CHECK_MS);
  }

  win.once("ready-to-show", () => holdTopmost("ready-to-show", { force: true }));
  win.on("show", () => holdTopmost("show", { force: true }));
  win.on("blur", () => {
    pinFrame("blur", { always: true });
    holdTopmost("blur", { force: true });
  });
  win.on("focus", () => pinFrame("focus", { always: true }));
  win.on("resize", () => pinFrame("resize"));

  const recorderReady = new Promise((resolve) => {
    ipcMain.once("flip:recorder-ready", () => resolve(true));
  });
  const recorder = createRecorderWindow();

  const qwen = createQwenSidecar({
    log: (message) => log("info", message),
    getModel: () => getSettings().qwenModel,
    getSpeaker: () => getSettings().qwenSpeaker,
  });
  let voiceNotice = "";
  const tts = createTts({
    isPaused: () => flipPaused,
    sidecar: qwen,
    onSpeaking: () => {
      syncWake();
      syncOwwScoring();
    },
    onVoiceNotice(line) {
      voiceNotice = line || "";
      tray.refresh();
      if (!line || phase !== "idle" || listening || flipPaused) return;
      sendState({ state: "idle", text: line, autoHideMs: 8000 });
    },
    sendSpeech(payload) {
      if (!win.isDestroyed()) win.webContents.send("flip:speech", payload);
    },
  });
  const flow = createAskFlow({
    transcribe: (pcm, sampleRate, settings) => transcribePcm(pcm, sampleRate, settings),
    prepareCapture: () => beginWarmCapture(),
    capture: async (targets, settings) => {
      const numbered = sortDisplays(screen.getAllDisplays());
      const wanted = new Set(targets.map((item) => item.number));
      const chosen = numbered.filter((item) => wanted.has(item.number));
      const pending = warmCapture;
      warmCapture = null;
      if (pending && Date.now() - pending.at < 20000) {
        try {
          const images = await pending.job;
          const shot = pickWarmShot(images, chosen[0]?.number);
          if (shot) {
            const elapsed = Number.isFinite(images.elapsedMs) ? images.elapsedMs : Date.now() - pending.at;
            log("info", `Capture: ready from the shot started with transcription (${elapsed} ms).`);
            return [shot];
          }
        } catch (error) {
          log("warn", `Capture: the early shot failed (${error.message}).`);
        }
      }
      capturing = true;
      try {
        return await withTimeout(
          captureMonitors(chosen, {
            maxLongEdge: QUESTION_LONG_EDGE,
            jpegQuality: settings.capture.jpegQuality,
          }, questionCaptureOptions()),
          10000,
          "I could not capture the screen in time. Try again.",
        );
      } finally {
        capturing = false;
      }
    },
    answer: (input) => askModel({
      ...input,
      onUsage: (usage, model, extra) => {
        if (extra?.provider === "grok" || resolveQaProvider(input.settings) === "grok") {
          const usd = Number.isFinite(Number(extra?.costUsd)) ? Number(extra.costUsd) : grokCostUsd(usage);
          const today = recordExtraUsd(usd);
          log("info", `Cost: this call ${formatCostUsd(usd)}. ${formatTrayCost(today)}.`);
          tray.refresh();
          return { usd, today };
        }
        const cost = recordUsage({
          usage,
          prices: input.settings.models?.prices,
          model: model || input.settings.model,
        });
        log("info", `Cost: this call ${formatCostUsd(cost.usd)}. ${formatTrayCost(cost.today)}.`);
        tray.refresh();
        return cost;
      },
    }),
    speak: tts,
    log: (message) => log("info", message),
    onAnswer: (entry) => {
      recordQuestion(entry);
      saveKeptAsk({
        root: SAVED,
        at: entry.at,
        mode: entry.tier,
        question: entry.question,
        answer: entry.answer,
        costUsd: entry.costUsd,
        image: entry.image,
        pcm: entry.pcm,
        sampleRate: entry.sampleRate,
      }).catch((error) => log("error", `Could not keep the ask: ${error.message}`));
    },
    onAnswerStart: () => tts.warmConnection(),
    onSpeechStart: () => tts.stopWarm(),
    onAnswerEnd: () => tts.stopWarm(),
    onSpoken: (entry) => {
      const question = String(entry?.question || "").trim();
      const answer = String(entry?.answer || "").trim();
      if (!question || !answer) return;
      const url = envValue(readEnvFile(), "DISCORD_WEBHOOK_URL") || String(process.env.DISCORD_WEBHOOK_URL || "").trim();
      const embed = buildDiscordQaEmbed({
        question,
        answer,
        totalMs: entry.totalMs,
        xSearchMs: entry.xSearchMs,
        timestamp: entry.timestamp,
      });
      sendDiscordQaWebhook(url, embed).then((result) => {
        if (result.skipped) return;
        if (result.ok) log("info", "Discord webhook posted Q&A.");
        else if (result.status) log("warn", `Discord webhook post failed (HTTP ${result.status}).`);
        else log("warn", "Discord webhook post failed.");
      }).catch(() => {
        log("warn", "Discord webhook post failed.");
      });
    },
    onAsk: ({ tier }) => {
      recordAsk({ tier });
      tray.refresh();
    },
    onEscalate: () => {
      recordAsk({ tier: "hard" });
      tray.refresh();
    },
    loadContext: () => {
      const settings = getSettings();
      const numbered = visibleMonitors(sortDisplays(screen.getAllDisplays()), settings.hiddenMonitorIds);
      const cursor = screen.getCursorScreenPoint();
      const nearestNumber = numberForDisplay(
        numbered,
        screen.getDisplayNearestPoint(cursor),
      );
      if (askAutoRoute) {
        return {
          settings: { ...settings, autoRoute: true },
          autoRoute: true,
          tier: "fast",
          numbered,
          cursor,
          nearestNumber,
        };
      }
      const model = askModel || resolveAskModel(settings, "fast");
      const tier = model === settings.models.fast ? "fast" : "hard";
      return {
        settings: { ...settings, model, tier },
        tier,
        numbered,
        cursor,
        nearestNumber,
      };
    },
    onState: (payload) => {
      phase = payload.state || "idle";
      if (phase !== "listening") listening = false;
      if (phase === "idle") wakeListenOpen = false;
      wakeMachine.askSettled({ phase, listening });
      syncOwwScoring();
      watchWakeLock();
      sendState(payload);
      syncWake();
      syncDismiss();
    },
  });

  function sendState(payload) {
    if (!wakeClipUi) lastUi = payload;
    if (!win.isDestroyed()) win.webContents.send("flip:state", payload);
    const open = payload?.state === "talking" || payload?.state === "thinking";
    if (open && !bubbleOpen) holdTopmost("bubble", { force: true });
    bubbleOpen = open;
  }

  function sendRecorder(payload) {
    if (!recorder.isDestroyed()) recorder.webContents.send("flip:recorder", payload);
  }

  function trayState() {
    const settings = getSettings();
    const base = {
      manualPause,
      flipPaused,
      startWithWindows: settings.startWithWindows !== false,
      wakeListen: settings.wakeListen !== false,
      qaProvider: resolveQaProvider(settings),
      claudeModel: resolveClaudeModel(settings),
      grokModel: resolveGrokModel(settings),
    };
    const voice = settings.voice === "kokoro" ? "kokoro" : "serena";
    const qwenModel = settings.qwenModel === "1.7B" ? "1.7B" : "0.6B";
    const qwenSpeaker = settings.qwenSpeaker === "Ryan" || settings.qwenSpeaker === "Serena" ? settings.qwenSpeaker : "Aiden";
    const cost = formatTrayCost(todayCost());
    const tooltip = voiceNotice || cost;
    if (flipPaused) {
      return { ...base, voice, qwenModel, qwenSpeaker, cost, tooltip, statusLabel: voiceNotice || "Flip is paused" };
    }
    if (screenRecording) {
      return { ...base, voice, qwenModel, qwenSpeaker, cost, tooltip, statusLabel: voiceNotice || "Recording monitor 1" };
    }
    if (manualPause) {
      return { ...base, voice, qwenModel, qwenSpeaker, cost, tooltip, statusLabel: voiceNotice || "Background recording is paused" };
    }
    return { ...base, voice, qwenModel, qwenSpeaker, cost, tooltip, statusLabel: voiceNotice || "Background recording is on" };
  }

  function sendMode() {
    if (!win.isDestroyed()) {
      win.webContents.send("flip:mode", { paused: flipPaused, recording: screenRecording });
    }
    tray.refresh();
  }

  async function setFlipPaused(next) {
    if (next && screenRecording) await stopScreenRecording();
    if (next === flipPaused) return;
    flipPaused = next;
    if (next) tts.stop();
    log("info", next ? "Flip paused." : "Flip resumed.");
    const allowed = allowedWhilePaused(flipPaused);
    sendRecorder({ type: "mic", open: allowed.mic });
    archiveOn = allowed.backgroundCapture && !manualPause;
    sendRecorder({
      type: "archive",
      paused: !archiveOn,
      chunkMs: getSettings().recorder.audioChunkMs,
    });
    sendMode();
    syncWake();
    syncDismiss();
  }

  function waitForRecordingStop() {
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, 8000);
      recordingStopped = () => {
        clearTimeout(timer);
        recordingStopped = null;
        resolve();
      };
    });
  }

  async function stopScreenRecording() {
    if (!screenRecording && !recordingPath) return;
    const file = recordingPath;
    const waiter = waitForRecordingStop();
    sendRecorder({ type: "screen-stop" });
    await waiter;
    screenRecording = false;
    recordingPath = "";
    log("info", `Recording saved: ${file}`);
    sendMode();
    syncWake();
  }

  async function startScreenRecording() {
    if (screenRecording) {
      await stopScreenRecording();
      return;
    }
    const primary = screen.getPrimaryDisplay();
    const size = primary.size || { width: primary.bounds.width, height: primary.bounds.height };
    const name = recordingFilename(new Date());
    await fs.mkdir(SAVED_RECORDINGS, { recursive: true });
    recordingPath = path.join(SAVED_RECORDINGS, name);
    await fs.writeFile(recordingPath, Buffer.alloc(0));
    screenRecording = true;
    log("info", `Recording monitor 1 to ${recordingPath}.`);
    sendMode();
    syncWake();
    sendRecorder({ type: "screen-start", width: size.width, height: size.height });
  }

  async function openSavedFolder() {
    await fs.mkdir(SAVED, { recursive: true });
    await fs.mkdir(SAVED_RECORDINGS, { recursive: true });
    await fs.mkdir(KEPT_AUDIO, { recursive: true });
    await fs.mkdir(KEPT_CHATS, { recursive: true });
    await fs.mkdir(KEPT_SHOTS, { recursive: true });
    const error = await shell.openPath(SAVED);
    if (error) log("error", `Could not open the saved folder: ${error}`);
  }

  const tray = createTray({
    getState: trayState,
    onFlipPauseToggle: () => setFlipPaused(!flipPaused),
    onPauseToggle: () => {
      manualPause = !manualPause;
      archiveOn = !manualPause && !flipPaused;
      sendRecorder({
        type: "archive",
        paused: !archiveOn,
        chunkMs: getSettings().recorder.audioChunkMs,
      });
      log("info", manualPause ? "Background recording paused by you." : "Background recording resumed by you.");
      tray.refresh();
    },
    onVoice: (voice) => {
      const next = voice === "kokoro" ? "kokoro" : "serena";
      updateSettings({ voice: next });
      log("info", `Voice set to ${next === "kokoro" ? "Kokoro" : "Qwen"}. The next sentence uses it.`);
      if (next === "kokoro") qwen.stop();
      else qwen.start({ user: true }).catch(() => {});
      tray.refresh();
    },
    onQwenModel: (model) => {
      const next = model === "1.7B" ? "1.7B" : "0.6B";
      if (getSettings().qwenModel === next) return;
      updateSettings({ qwenModel: next });
      log("info", `Qwen model set to ${next}.`);
      if (getSettings().voice !== "kokoro") {
        qwen.stop();
        qwen.start({ user: true }).catch(() => {});
      }
      tray.refresh();
    },
    onQwenSpeaker: (speaker) => {
      const next = speaker === "Ryan" || speaker === "Serena" ? speaker : "Aiden";
      if (getSettings().qwenSpeaker === next) return;
      updateSettings({ qwenSpeaker: next });
      log("info", `Qwen speaker set to ${next}. The next answer uses it.`);
      tray.refresh();
    },
    onWakeListen: (enabled) => {
      updateSettings({ wakeListen: Boolean(enabled) });
      log("info", enabled ? "Wake listening on." : "Wake listening off.");
      syncWake();
      tray.refresh();
    },
    onStartWithWindows: (enabled) => {
      updateSettings({ startWithWindows: Boolean(enabled) });
      applyLogin(Boolean(enabled));
      log("info", enabled ? "Start with Windows turned on." : "Start with Windows turned off.");
      tray.refresh();
    },
    onQaProvider: (provider) => {
      const next = resolveQaProvider({ qaProvider: provider });
      if (resolveQaProvider(getSettings()) === next) return;
      updateSettings({ qaProvider: next });
      log("info", next === "none"
        ? "API Selection: both providers off."
        : `API Selection: ${next === "claude" ? "Claude" : "Grok API"} on.`);
      tray.refresh();
    },
    onClaudeModel: (model) => {
      const next = resolveClaudeModel({ claudeModel: model });
      if (resolveClaudeModel(getSettings()) === next) return;
      updateSettings({ claudeModel: next });
      log("info", `Claude model set to ${next}.`);
      tray.refresh();
    },
    onGrokModel: (model) => {
      const next = resolveGrokModel({ grok: { model } });
      if (resolveGrokModel(getSettings()) === next) return;
      updateSettings({ grok: { model: next, fast: next, hard: next } });
      log("info", `Grok model set to ${next}.`);
      tray.refresh();
    },
    onBringHere: () => bringToPrimary(),
    onOpenRecycle: async () => {
      await fs.mkdir(RECYCLE, { recursive: true });
      const error = await shell.openPath(RECYCLE);
      if (error) log("error", `Could not open the recycle folder: ${error}`);
    },
    onOpenSettings: () => openSettingsWindow(),
    onQuit: () => quit(),
  });

  function applyLogin(openAtLogin) {
    const options = loginItemOptions({
      openAtLogin,
      execPath: process.execPath,
      appPath: app.getAppPath(),
      packaged: app.isPackaged,
    });
    if (process.platform === "win32") {
      try {
        app.setLoginItemSettings(options);
      } catch (error) {
        log("error", `Could not update Start with Windows: ${error.message}`);
      }
    }
    const launch = options.args.length ? `${options.path} ${options.args.join(" ")}` : options.path;
    log("info", openAtLogin
      ? `Start with Windows: ${launch}`
      : "Start with Windows is off.");
  }

  function armCostMidnight() {
    clearTimeout(costTimer);
    const now = new Date();
    const next = new Date(now);
    next.setHours(24, 0, 0, 0);
    costTimer = setTimeout(() => {
      tray.refresh();
      armCostMidnight();
    }, Math.max(1000, next.getTime() - now.getTime()));
  }

  applyLogin(getSettings().startWithWindows !== false);
  armCostMidnight();

  function cleanup() {
    if (cleaned) return;
    cleaned = true;
    stopped = true;
    clearInterval(dragTimer);
    clearTimeout(loopTimer);
    clearTimeout(costTimer);
    clearTimeout(topmostTimer);
    screen.off("display-added", onDisplayAdded);
    screen.off("display-removed", onDisplayRemoved);
    screen.off("display-metrics-changed", onDisplayMetrics);
    stopRetention();
    tts.dispose();
    qwen.stop();
    disposeSpeech();
    tray.destroy();
  }

  function quit() {
    cleanup();
    onQuit();
  }

  function currentDisplays() {
    const primaryId = screen.getPrimaryDisplay().id;
    return screen.getAllDisplays().map((display) => ({
      id: display.id,
      primary: display.id === primaryId,
      scaleFactor: display.scaleFactor,
      bounds: display.bounds,
      workArea: display.workArea,
    }));
  }

  function logPlacement(displays) {
    log("info", `Displays: ${describeDisplays(displays)}`);
  }

  function readFrame() {
    const bounds = win.getBounds();
    let zoom = 1;
    try { zoom = win.webContents.getZoomFactor(); } catch { /* page not ready */ }
    const display = screen.getDisplayMatching(bounds);
    return {
      ...bounds,
      zoom,
      focused: win.isFocused(),
      dpr: display?.scaleFactor,
    };
  }

  function pinFrame(reason, { always = false } = {}) {
    if (enforcingSize || win.isDestroyed() || dragQuiet()) return;
    if (Date.now() - lastPinAt < PIN_GAP_MS) return;
    const frame = readFrame();
    const drift = frameDrift({
      width: frame.width,
      height: frame.height,
      zoom: frame.zoom,
      page: FLIP_PAGE,
      dpr: frame.dpr,
    });
    const action = pinAction({
      reason,
      width: frame.width,
      height: frame.height,
      zoom: frame.zoom,
      page: FLIP_PAGE,
      dpr: frame.dpr,
      dragging: false,
      quietMs: Infinity,
      sincePinMs: Date.now() - lastPinAt,
      moved: reason === "resize",
    });
    if (always || drift.pin || drift.echo) log("info", frameLog({ reason, ...frame }));
    if (!action.bounds && !action.zoom) return;
    lastPinAt = Date.now();
    enforcingSize = true;
    try {
      if (action.zoom) win.webContents.setZoomFactor(1);
      if (action.bounds && anchor) {
        const placed = placeAtAnchor({ anchor, ...FLIP_PAGE });
        win.setBounds({ x: placed.x, y: placed.y, width: placed.width, height: placed.height }, false);
        logicalSize = { width: FLIP_PAGE.width, height: FLIP_PAGE.height };
        lastBounds = { x: placed.x, y: placed.y, width: FLIP_PAGE.width, height: FLIP_PAGE.height };
      }
      log("info", `Window: frame pinned (${reason}).`);
    } finally {
      enforcingSize = false;
    }
  }

  function enforceLogicalSize() {
    pinFrame("size");
  }

  function placeBounds(bounds, reason) {
    if (win.isDestroyed()) return;
    const next = {
      x: Math.round(bounds.x),
      y: Math.round(bounds.y),
      width: Math.round(bounds.width),
      height: Math.round(bounds.height),
    };
    if (
      lastBounds
      && next.x === lastBounds.x
      && next.y === lastBounds.y
      && next.width === lastBounds.width
      && next.height === lastBounds.height
    ) return;
    const current = lastBounds || { x: next.x, y: next.y, ...logicalSize };
    for (const write of boundsWrites({ current, next })) {
      if (write.op === "maximum") win.setMaximumSize(write.width, write.height);
      else if (write.op === "minimum") win.setMinimumSize(write.width, write.height);
      else win.setBounds({ x: write.x, y: write.y, width: write.width, height: write.height });
    }
    logicalSize = { width: next.width, height: next.height };
    lastBounds = next;
    holdTopmost("bounds", { force: true });
    log("info", `Flip window x=${next.x} y=${next.y} w=${next.width} h=${next.height} (${reason || "move"}).`);
  }

  function placeAt(x, y, reason) {
    placeBounds({ x, y, width: logicalSize.width, height: logicalSize.height }, reason);
  }

  function persistPlacement() {
    if (!positionPersisted || !anchor || win.isDestroyed()) return;
    const [x, y] = win.getPosition();
    updateSettings({
      windowPosition: { x, y, anchorX: anchor.x, anchorY: anchor.y },
    });
  }

  function placeCharacter() {
    const displays = currentDisplays();
    if (!displays.length || win.isDestroyed()) return;
    if (anchor) {
      const placed = placeAtAnchor({
        anchor,
        width: logicalSize.width,
        height: logicalSize.height,
      });
      placeBounds(placed, "anchor");
      logPlacement(displays);
      return;
    }
    const placed = chooseStartPosition({
      displays,
      settings: getSettings(),
      windowSize: logicalSize,
    });
    placeAt(placed.x, placed.y, placed.reason || "start");
    logPlacement(displays);
    if (placed.reason === "saved-offscreen" || placed.reason === "saved") {
      const [x, y] = win.getPosition();
      const saved = getSettings().windowPosition;
      if (!saved || saved.x !== x || saved.y !== y) {
        updateSettings({ windowPosition: { x, y } });
      }
    }
  }

  function bringToPrimary() {
    const displays = currentDisplays();
    if (!displays.length || win.isDestroyed()) return;
    const placed = bottomRightOf(primaryDisplay(displays), logicalSize);
    placeAt(placed.x, placed.y, "bring-here");
    const point = spiderPoint(logicalSize.width, logicalSize.height);
    anchor = { x: placed.x + point.spiderX, y: placed.y + point.spiderY };
    positionPersisted = true;
    updateSettings({ windowPosition: { x: placed.x, y: placed.y, anchorX: anchor.x, anchorY: anchor.y } });
    win.showInactive();
    holdTopmost("show", { force: true });
    logPlacement(displays);
  }

  function stopDrag() {
    clearInterval(dragTimer);
    dragTimer = null;
    const finished = drag;
    drag = null;
    dragQuietUntil = Date.now() + PIN_QUIET_MS;
    setTimeout(() => {
      if (!drag) pinFrame("drag-end");
    }, PIN_QUIET_MS);
    return finished;
  }

  ipcMain.handle("flip:get-bounds", (event) => {
    if (event.sender !== win.webContents || win.isDestroyed()) return null;
    const [x, y] = win.getPosition();
    const [width, height] = win.getSize();
    return { x, y, width, height };
  });

  ipcMain.on("flip:drag-start", (event) => {
    if (event.sender !== win.webContents || win.isDestroyed() || drag) return;
    const cursor = screen.getCursorScreenPoint();
    const [x, y] = win.getPosition();
    drag = {
      offsetX: cursor.x - x,
      offsetY: cursor.y - y,
      startX: cursor.x,
      startY: cursor.y,
      moved: false,
      displays: currentDisplays(),
      lastGood: { x, y },
    };
    const lock = pageSizeLock(FLIP_PAGE);
    win.setResizable(lock.resizable);
    win.setMinimumSize(lock.minWidth, lock.minHeight);
    win.setMaximumSize(lock.maxWidth, lock.maxHeight);
    win.setAspectRatio(lock.aspect);
    // One sample per frame. Pointer-move IPC at mouse-poll rate was jerky
    // and each one called setBounds, which grows the window across DPI.
    dragTimer = setInterval(() => {
      if (!drag || win.isDestroyed()) return;
      const cursorNow = screen.getCursorScreenPoint();
      const dx = cursorNow.x - drag.startX;
      const dy = cursorNow.y - drag.startY;
      if (!drag.moved && Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
      drag.moved = true;
      const step = dragPosition({
        cursorX: cursorNow.x,
        cursorY: cursorNow.y,
        offsetX: drag.offsetX,
        offsetY: drag.offsetY,
      });
      const lock = pageSizeLock(FLIP_PAGE);
      win.setResizable(lock.resizable);
      win.setMinimumSize(lock.minWidth, lock.minHeight);
      win.setMaximumSize(lock.maxWidth, lock.maxHeight);
      win.setPosition(step.x, step.y);
      if (clampPosition({ x: step.x, y: step.y, ...logicalSize }, drag.displays)) {
        drag.lastGood = { x: step.x, y: step.y };
      }
    }, 16);
  });

  ipcMain.handle("flip:drag-end", (event) => {
    if (event.sender !== win.webContents) return { moved: false };
    const finished = stopDrag();
    if (!finished?.moved || win.isDestroyed()) return { moved: false };
    const [x, y] = win.getPosition();
    // Only the visible spider must stay on a monitor. The transparent page
    // around him may hang off, so a drop on a short monitor stays put.
    const parked = clampDropToSpider({ x, y, ...logicalSize }, currentDisplays());
    placeBounds({ x: parked.x, y: parked.y, width: logicalSize.width, height: logicalSize.height }, "park");
    const point = spiderPoint(logicalSize.width, logicalSize.height);
    anchor = { x: parked.x + point.spiderX, y: parked.y + point.spiderY };
    positionPersisted = true;
    persistPlacement();
    const [width, height] = win.getSize();
    log("info", `Flip parked at x=${parked.x} y=${parked.y} w=${width} h=${height}, spider ${anchor.x},${anchor.y}.`);
    return { moved: true };
  });

  function setMousePassThrough(pass) {
    mousePassed = Boolean(pass);
    if (win.isDestroyed() || capturing) return;
    if (mousePassed) win.setIgnoreMouseEvents(true, { forward: true });
    else win.setIgnoreMouseEvents(false);
  }

  ipcMain.on("flip:mouse-passthrough", (event, pass) => {
    if (event.sender !== win.webContents) return;
    setMousePassThrough(Boolean(pass));
  });

  // Listening, thinking, and the answer share one page. A content report
  // must not move or resize the window. Parking and dragging still do.
  ipcMain.on("flip:content-size", (event) => {
    if (event.sender !== win.webContents) return;
  });

  ipcMain.on("flip:frame", (event, payload) => {
    if (event.sender !== win.webContents) return;
    const view = acceptViewport(payload, FLIP_PAGE);
    if (!view.valid) return;
    const scale = Number.isFinite(view.dpr) ? view.dpr.toFixed(2) : "?";
    log("info", `Window: renderer ${payload?.reason || "resize"} inner ${view.width}x${view.height} dpr ${scale}.`);
    if (!view.accept) pinFrame("renderer");
  });

  ipcMain.handle("flip:single-click", async (event) => {
    if (event.sender !== win.webContents) return { handled: false };
    if (screenRecording) {
      await stopScreenRecording();
      return { handled: true };
    }
    return { handled: false };
  });

  ipcMain.on("flip:menu", async (event, action) => {
    if (event.sender !== win.webContents) return;
    if (action === "pause") await setFlipPaused(true);
    else if (action === "resume") await setFlipPaused(false);
    else if (action === "record") await startScreenRecording();
    else if (action === "folder") await openSavedFolder();
  });

  ipcMain.on("flip:video-chunk", (_event, bytes) => {
    if (!recordingPath || !bytes) return;
    const file = recordingPath;
    const chunk = Buffer.from(bytes);
    fsSync.appendFileSync(file, chunk);
  });

  ipcMain.on("flip:recording-stopped", () => {
    screenRecording = false;
    sendMode();
    recordingStopped?.();
  });

  session.defaultSession.setDisplayMediaRequestHandler(async (_request, callback) => {
    try {
      const primary = screen.getPrimaryDisplay();
      const sources = await desktopCapturer.getSources({
        types: ["screen"],
        thumbnailSize: { width: 0, height: 0 },
        fetchWindowIcons: false,
      });
      const source = sources.find((item) => String(item.display_id) === String(primary.id)) || sources[0];
      callback(source ? { video: source } : {});
    } catch (error) {
      log("error", `Could not pick monitor 1 for recording: ${error.message}`);
      callback({});
    }
  });

  ipcMain.on("flip:stop-speech", (event) => {
    if (event.sender !== win.webContents) return;
    tts.stopByUser();
  });

  ipcMain.on("flip:dismiss", (event) => {
    if (event.sender !== win.webContents) return;
    log("info", "Ask: dismissed.");
    flow.cancel();
    tts.stop();
    listening = false;
    wakeListenOpen = false;
    phase = "idle";
    wakeMachine.release();
    sendState({ state: "idle", text: "" });
    syncWake();
  });

  function onDisplayAdded() {
    holdTopmost("display-added", { force: true });
  }
  function onDisplayRemoved() {
    holdTopmost("display-removed", { force: true });
  }
  function onDisplayMetrics() {
    enforceLogicalSize();
    holdTopmost("display-metrics-changed", { force: true });
  }
  win.on("moved", () => enforceLogicalSize());
  screen.on("display-added", onDisplayAdded);
  screen.on("display-removed", onDisplayRemoved);
  screen.on("display-metrics-changed", onDisplayMetrics);

  ipcMain.handle("flip:copy-answer", (event, text) => {
    if (event.sender !== win.webContents) return false;
    const value = String(text || "");
    clipboard.writeText(value);
    log("info", `Copied the answer (${value.length} characters).`);
    return true;
  });

  function syncDismiss() {
    const settings = getSettings();
    const dismiss = settings.voiceDismiss || {};
    const armed = voiceDismissActive({
      enabled: dismiss.enabled !== false,
      paused: flipPaused,
      phase,
    });
    if (armed !== dismissWasArmed) {
      dismissWasArmed = armed;
      log("info", armed
        ? "Voice dismiss: armed (phase=talking)."
        : `Voice dismiss: disarmed (phase=${phase}).`);
    }
    if (!armed) {
      dismissEpoch += 1;
      dismissOwwGates = null;
    }
    const listeners = dismissListeners(dismiss.engine || "both");
    sendRecorder({
      type: "dismiss",
      armed: armed && listeners.whisper,
      silenceMs: DISMISS_SILENCE_MS,
      maxMs: DISMISS_MAX_MS,
      threshold: settings.wake?.vadThreshold || 0.012,
    });
    syncWake();
  }

  function dismissModelLive() {
    const dismiss = getSettings().voiceDismiss || {};
    return Boolean(owwLoaded?.dismiss?.stop && owwLoaded?.dismiss?.done) && dismissOwwActive({
      enabled: dismiss.enabled !== false,
      paused: flipPaused,
      phase,
      engine: dismiss.engine || "both",
    });
  }

  function scoringLive() {
    return owwLive() || dismissModelLive();
  }

  function dismissGates() {
    const dismiss = getSettings().voiceDismiss || {};
    if (!dismissOwwGates) {
      const options = {
        threshold: dismiss.owwThreshold ?? 0.9,
        patience: dismiss.owwPatience ?? 2,
        cooldownMs: dismiss.owwCooldownMs ?? 1500,
      };
      dismissOwwGates = {
        stop: createScorePatience(options),
        done: createScorePatience(options),
      };
    }
    return dismissOwwGates;
  }

  function rememberDismissMic(samples) {
    const live = dismissModelLive();
    if (!live) {
      if (dismissMicArmed) dismissMic = createSampleRing(16000);
      dismissMicArmed = false;
      return;
    }
    dismissMicArmed = true;
    dismissMic.push(samples);
  }

  async function considerDismissOww(now) {
    if (!dismissModelLive()) {
      dismissOwwGates = null;
      dismissConfirming = false;
      return false;
    }
    const dismiss = getSettings().voiceDismiss || {};
    const keywords = new Set(dismiss.keywords || ["done", "stop"]);
    const rows = owwSession.model().lastEmbeddings;
    const gates = dismissGates();
    for (const word of ["stop", "done"]) {
      if (!keywords.has(word)) continue;
      let headScore = null;
      try {
        headScore = await scoreDismissHead(owwLoaded, rows, word);
      } catch (error) {
        log("warn", `Voice dismiss: openWakeWord failed (${error.message}).`);
        return false;
      }
      if (headScore == null) continue;
      const decision = gates[word].push(headScore, now);
      if (!decision.fire) continue;
      if (dismissConfirming) {
        gates[word].cancelQuiet();
        continue;
      }
      dismissConfirming = true;
      const epoch = dismissEpoch;
      try {
        const snap = dismissMic.snapshot();
        const tail = snap.length > 16000 ? snap.subarray(snap.length - 16000) : snap;
        const levels = clipLevels(pcm16ToFloat32(tail), 16000);
        const echo = echoCoversHit({
          micRms: levels.rms,
          ttsRms: tts.playbackRms?.(now) || 0,
        });
        let text = "";
        const pcm = intRangeToPcm16(tail);
        if (pcm.length >= 1600) {
          try {
            text = await transcribePcm(pcm, 16000, getSettings(), { promptText: WHISPER_DISMISS_PROMPT });
          } catch (error) {
            log("warn", `Voice dismiss: whisper confirmation failed (${error.message}).`);
          }
        }
        const verdict = owwDismissVerdict({
          keyword: word,
          score: headScore,
          rms: levels.rms,
          peak: levels.peak,
          voicedMs: levels.voicedMs,
          whisperText: text,
          echo,
          keywords: dismiss.keywords,
        });
        log("info", verdict.log);
        // Keep the cooldown. A saturated false score must not transcribe every frame.
        if (verdict.action !== "dismiss") return false;
        const still = epoch === dismissEpoch && dismissModelLive();
        if (!still) return false;
        applyVoiceDismiss(verdict.keyword);
        return true;
      } finally {
        dismissConfirming = false;
      }
    }
    return false;
  }

  function applyVoiceDismiss(keyword) {
    dismissEpoch += 1;
    log("info", `Voice dismiss: heard "${keyword}".`);
    tts.stopByUser();
    flow.cancel();
    listening = false;
    wakeListenOpen = false;
    placeholderUi = false;
    phase = "idle";
    wakeMachine.release();
    sendState({ state: "idle", text: "", nod: true });
    syncWake();
    syncOwwScoring();
    syncDismiss();
  }

  function syncWake() {
    const settings = getSettings();
    const wake = settings.wake || {};
    const armed = wakeSpotting({
      enabled: settings.wakeListen !== false,
      paused: flipPaused,
      listening,
      thinking: phase === "thinking",
      speaking: tts.isSpeaking(),
      recording: screenRecording,
    });
    sendRecorder({
      type: "wake",
      armed,
      owwArmed: scoringLive(),
      owwRaw: dismissModelLive(),
      silenceMs: QUESTION_END_SILENCE_MS,
      maxMs: WHISPER_WAKE_MAX_MS,
      threshold: wake.vadThreshold || settings.vadThreshold,
      preRollMs: wake.preRollMs,
      overlapMs: wake.overlapMs,
      gainTarget: wake.gainTarget,
      engine: wakeEngine,
    });
  }

  function releaseWake(reason) {
    if (!wakeMachine.held()) return;
    wakeMachine.release();
    if (reason) log("warn", reason);
  }

  function owwLive() {
    if (flipPaused || screenRecording || listening) return false;
    if (getSettings().wakeListen === false) return false;
    if (!wakeListeners(wakeEngine).oww || !owwLoaded || !owwSession) return false;
    if (tts.isSpeaking()) return true;
    if (wakeClipUi || wakePeeking || wakeDraining) return true;
    return spottingNow();
  }

  function syncOwwScoring(now = Date.now()) {
    const live = scoringLive();
    if (live === owwScoring) return live;
    if (!live) owwSession?.reset();
    else owwSession?.resume(now);
    owwScoring = live;
    return live;
  }

  function reviewWakeQuestion(text) {
    if (!wakeListenOpen) return { action: "ask" };
    const decision = wakeQuestionDecision(text, {
      elapsedMs: Date.now() - wakeTriggeredAt,
      waitMs: WAKE_QUESTION_WAIT_MS,
    });
    if (decision.action === "ask") {
      wakeMode = "fast";
      askAutoRoute = true;
      askModel = null;
      wakeListenOpen = false;
      log("info", "Ask: auto-route after Hey Flip.");
      return { action: "ask", question: decision.question };
    }
    return decision;
  }

  function watchWakeLock(now = Date.now()) {
    const warning = wakeMachine.tick(now, {
      phase,
      listening,
      speaking: tts.isSpeaking(),
    });
    if (warning) log("warn", warning);
  }

  function showWakeListening(mode, triggeredAt, options = {}) {
    const tier = mode === "hard" ? "hard" : "fast";
    const source = options.source || "oww";
    wakeMode = tier;
    wakeTriggeredAt = triggeredAt;
    wakeQuestionUntil = triggeredAt + WAKE_QUESTION_WAIT_MS;
    wakeListenOpen = true;
    placeholderUi = false;
    if (!win.isDestroyed()) {
      win.showInactive();
      holdTopmost("show", { force: true });
    }
    const remain = Math.max(500, wakeQuestionUntil - Date.now());
    const opened = beginListening(tier, Boolean(options.followUp), true, {
      force: true,
      waitMs: remain,
      preRoll: source === "oww" ? options.preRoll !== false : Boolean(options.preRoll),
      keepClip: Boolean(options.keepClip),
      barge: Boolean(options.barge),
      autoRoute: source !== "follow-up",
    });
    if (!opened) {
      wakeListenOpen = false;
      releaseWake();
      return false;
    }
    log("info", listeningShownLine(Date.now() - triggeredAt, source));
    return true;
  }

  function rejectOwwWake(line) {
    wakeConfirmEpoch += 1;
    listenGeneration += 1;
    log("info", line);
    listening = false;
    wakeListenOpen = false;
    placeholderUi = false;
    phase = "idle";
    wakeMachine.release();
    flow.cancel();
    sendRecorder({ type: "drop-utterance" });
    sendState({ state: "idle", text: "" });
    syncWake();
    syncOwwScoring();
  }

  async function confirmOwwWake(score) {
    const epoch = wakeConfirmEpoch;
    wakeConfirming = true;
    abandonWhisperClip();
    try {
      const snap = wakeMic.snapshot();
      const wanted = Math.round((16000 * WAKE_CONFIRM_AUDIO_MS) / 1000);
      const tail = snap.length > wanted ? snap.subarray(snap.length - wanted) : snap;
      const levels = clipLevels(pcm16ToFloat32(tail), 16000);
      let text = "";
      let outcome = "empty";
      if (!wakeEnergyOk(levels)) {
        outcome = "energy";
      } else if (tail.length >= 1600) {
        const pcm = intRangeToPcm16(tail);
        preemptRollingWhisper();
        let timer;
        try {
          const result = await Promise.race([
            transcribePcm(pcm, 16000, getSettings(), { promptText: "Hey Flip.", confirm: true }).then((value) => ({
              outcome: String(value || "").trim() ? "text" : "empty",
              text: value || "",
            })),
            new Promise((resolve) => {
              timer = setTimeout(() => resolve({ outcome: "timeout", text: "" }), WAKE_CONFIRM_MS);
            }),
          ]);
          outcome = result.outcome;
          text = result.text;
        } catch (error) {
          outcome = "error";
          log("warn", `Wake: whisper confirmation failed (${error.message}).`);
        } finally {
          clearTimeout(timer);
        }
      }
      if (epoch !== wakeConfirmEpoch || (!listening && phase !== "listening")) return;
      const verdict = owwWakeVerdict({
        score,
        rms: levels.rms,
        peak: levels.peak,
        voicedMs: levels.voicedMs,
        samples: tail.length,
        sampleRate: 16000,
        whisperText: text,
        outcome,
      });
      if (verdict.action === "confirm") {
        log("info", verdict.log);
        return;
      }
      rejectOwwWake(verdict.log);
    } catch (error) {
      if (epoch !== wakeConfirmEpoch || (!listening && phase !== "listening")) return;
      log("warn", `Wake: confirmation failed (${error.message}).`);
    } finally {
      wakeConfirming = false;
      drainWakeQueue();
    }
  }

  function dismissWakeClipUi() {
    if (!wakeClipUi) return;
    wakeClipUi = false;
    if (listening) return;
    wakeListenOpen = false;
    placeholderUi = false;
    const back = lastUi?.state ? lastUi : { state: "idle", text: "" };
    phase = back.state || "idle";
    sendState(back);
    syncOwwScoring();
  }

  function showWakeClipUi(source, triggeredAt) {
    if (listening || phase === "listening") return;
    wakeListenOpen = true;
    wakeClipUi = true;
    placeholderUi = false;
    phase = "listening";
    if (!win.isDestroyed()) {
      win.showInactive();
      holdTopmost("show", { force: true });
    }
    sendState({ state: "listening", text: "Listening…" });
    log("info", listeningShownLine(Date.now() - triggeredAt, source));
    syncOwwScoring();
  }

  function showThinkingPlaceholder(silenceMs) {
    if (phase !== "listening" && !listening && !wakeClipUi) return;
    placeholderUi = true;
    phase = "thinking";
    sendState({ state: "thinking", text: "Thinking…" });
    log("info", `UI: thinking placeholder after ${Math.round(Number(silenceMs) || 0)} ms silence`);
  }

  function acceptWake(mode, question) {
    log("info", "Wake: heard Hey Flip");
    wakeMode = "fast";
    askAutoRoute = true;
    if (!question) {
      if (wakeClipUi || listening) {
        const opened = beginListening(wakeMode, false, true, { force: true, preRoll: false });
        if (!opened) {
          releaseWake();
          dismissWakeClipUi();
        } else {
          wakeClipUi = false;
          lastUi = { state: "listening", text: "Listening…" };
        }
        return;
      }
      showWakeListening(wakeMode, Date.now(), { source: "whisper", preRoll: false });
      return;
    }
    if (!allowedWhilePaused(flipPaused).asks || screenRecording) {
      releaseWake();
      wakeClipUi = false;
      return;
    }
    askModel = null;
    wakeListenOpen = false;
    placeholderUi = false;
    listening = false;
    flow.cancel();
    flow.start({ followUp: false });
    phase = "thinking";
    wakeClipUi = false;
    sendState({ state: "thinking", text: "Thinking…" });
    syncOwwScoring();
    Promise.resolve(flow.submit({ transcript: question, reason: "wake" })).finally(() => {
      wakeMachine.askSettled({ phase, listening });
      if (wakeMachine.held() && !listening && phase !== "listening" && phase !== "thinking") {
        releaseWake("Wake lock still held after the ask. Releasing it.");
      }
    });
  }

  function beginListening(choice, followUp = false, fromWake = false, options = {}) {
    const force = Boolean(options.force);
    if (!allowedWhilePaused(flipPaused).asks || screenRecording) {
      log("info", flipPaused ? "Ask ignored because Flip is paused." : "Ask ignored while a monitor recording is in progress.");
      return false;
    }
    if (listening && !force) return false;
    if (fromWake && !options.barge && phase !== "idle" && phase !== "listening") return false;
    listenGeneration += 1;
    placeholderUi = false;
    owwSession?.reset();
    if (!fromWake || options.barge || phase === "idle" || phase === "listening") {
      flow.cancel();
      tts.stop();
    }
    flow.start({ followUp: Boolean(followUp) });
    listening = true;
    phase = "listening";
    const tier = choice === "hard" ? "hard" : "fast";
    const autoRoute = fromWake && options.autoRoute !== false;
    if (!autoRoute) {
      askAutoRoute = false;
      askModel = resolveAskModel(getSettings(), tier);
      log("info", `Ask: ${tier} model ${askModel}.`);
    } else {
      askAutoRoute = true;
      askModel = null;
      log("info", "Ask: listening for the question.");
    }
    const settings = getSettings();
    if (!win.isDestroyed()) win.showInactive();
    sendState({ state: "listening", text: "Listening…" });
    const waitMs = Number.isFinite(options.waitMs) ? options.waitMs : WAKE_QUESTION_WAIT_MS;
    sendRecorder({
      type: "begin-utterance",
      silenceMs: QUESTION_END_SILENCE_MS,
      threshold: settings.vadThreshold,
      maxMs: settings.vadMaxUtteranceMs,
      waitForSpeechMs: fromWake ? waitMs : 0,
      preRoll: Boolean(options.preRoll),
      keepClip: Boolean(options.keepClip),
    });
    syncWake();
    syncOwwScoring();
    return true;
  }

  ipcMain.on("flip:ask-start", (event, choice, followUp) => {
    if (event.sender !== win.webContents) return;
    if (followUp) {
      showWakeListening(choice === "hard" ? "hard" : "fast", Date.now(), {
        source: "follow-up",
        followUp: true,
        preRoll: false,
        barge: true,
      });
      return;
    }
    beginListening(choice, false);
  });

  ipcMain.on("flip:ask-stop", (event) => {
    if (event.sender !== win.webContents) return;
    if (!listening) return;
    sendRecorder({ type: "end-utterance" });
  });

  function spottingNow() {
    const settings = getSettings();
    return wakeSpotting({
      enabled: settings.wakeListen !== false,
      paused: flipPaused,
      listening,
      thinking: phase === "thinking",
      speaking: tts.isSpeaking(),
      recording: screenRecording,
    });
  }

  function logWakeDecision(decision) {
    if (getSettings().wake?.logTranscripts === false) return;
    log("debug", `Wake: transcript: ${clipTranscript(decision.text) || "(empty)"}`);
    if (decision.heard) log("debug", "Wake: decision wake.");
    else log("debug", `Wake: decision no wake (${decision.reason}).`);
  }

  function replyWakePeek(peekId, hit) {
    sendRecorder({ type: hit ? "wake-peek-hit" : "wake-peek-miss", peekId });
  }

  function abandonWhisperClip() {
    whisperEpoch += 1;
    wakeQueue = [];
    wakeClipUi = false;
  }

  function handoffWhisperQuestion(triggeredAt) {
    abandonWhisperClip();
    if (!wakeMachine.held() && !wakeMachine.acquire()) return;
    log("info", "Wake: handing the question to the recorder.");
    showWakeListening("fast", triggeredAt, {
      source: "whisper",
      preRoll: true,
      keepClip: true,
    });
  }

  async function considerWakePeek(payload) {
    const peekId = Number(payload?.peekId) || 0;
    if (wakeConfirming) {
      replyWakePeek(peekId, false);
      return;
    }
    const epoch = whisperEpoch;
    if (listening || phase === "listening") {
      replyWakePeek(peekId, true);
      return;
    }
    if (wakePeeking || wakeDraining) {
      replyWakePeek(peekId, false);
      return;
    }
    if (!wakeListeners(wakeEngine).whisper || !spottingNow()) {
      replyWakePeek(peekId, false);
      return;
    }
    const samples = asInt16(payload?.pcm);
    const sampleRate = Number(payload?.sampleRate) || 16000;
    if (!samples || samples.length < 1600 || samples.length > MAX_PCM_SAMPLES) {
      replyWakePeek(peekId, false);
      return;
    }
    wakePeeking = true;
    try {
      const text = await transcribePcm(samples, sampleRate, getSettings());
      if (epoch !== whisperEpoch || listening || wakeDraining) {
        replyWakePeek(peekId, true);
        return;
      }
      if (whisperPeekAction(text) !== "handoff" || !spottingNow()) {
        log("debug", "Wake: early transcript has no wake phrase.");
        replyWakePeek(peekId, false);
        return;
      }
      log("info", "Wake: early transcript has the wake phrase.");
      replyWakePeek(peekId, true);
      handoffWhisperQuestion(Date.now());
    } catch (error) {
      log("info", "Wake: early spot check failed.");
      replyWakePeek(peekId, false);
    } finally {
      wakePeeking = false;
      drainWakeQueue();
    }
  }

  async function handleWakeClip(payload) {
    if (wakeConfirming) return;
    if (!wakeListeners(wakeEngine).whisper) return;
    const settings = getSettings();
    if (!spottingNow()) {
      logWakeDecision({ text: "", heard: null, reason: "not spotting" });
      dismissWakeClipUi();
      return;
    }
    if (!wakeMachine.acquire()) {
      dismissWakeClipUi();
      return;
    }
    const epoch = whisperEpoch;
    const samples = asInt16(payload?.pcm);
    const sampleRate = Number(payload?.sampleRate) || 16000;
    if (!samples || samples.length < 1600 || samples.length > MAX_PCM_SAMPLES) {
      logWakeDecision({ text: "", heard: null, reason: "clip rejected" });
      wakeMachine.release();
      dismissWakeClipUi();
      return;
    }
    const showedThinking = whisperClosedClipUi({
      wakeConfirmed: wakeClipUi || phase === "listening",
    }) === "thinking";
    if (showedThinking) showThinkingPlaceholder(QUESTION_END_SILENCE_MS);
    let text = "";
    try {
      text = await transcribePcm(samples, sampleRate, settings);
    } catch (error) {
      log("info", "Wake: spot check failed.");
      logWakeDecision({ text: "", heard: null, reason: "spot check failed" });
      wakeMachine.release();
      dismissWakeClipUi();
      return;
    }
    if (epoch !== whisperEpoch || listening) {
      log("info", "Wake: dropped the whisper clip because openWakeWord took over.");
      return;
    }
    if (!showedThinking && !spottingNow()) {
      logWakeDecision({ text, heard: null, reason: "not spotting" });
      wakeMachine.release();
      dismissWakeClipUi();
      return;
    }
    const decision = decideWake({
      carry: wakeCarry,
      woke: wakeCarryWoke,
      transcript: text,
    });
    wakeCarry = decision.carry;
    wakeCarryWoke = decision.woke;
    logWakeDecision(decision);
    if (!decision.heard) {
      wakeMachine.release();
      dismissWakeClipUi();
      return;
    }
    sendRecorder({ type: "wake-drop-carry" });
    const parsed = wakeQuestionDecision(decision.text, { elapsedMs: 0 });
    acceptWake(parsed.mode, parsed.action === "ask" ? parsed.question : "");
  }

  function queueOwwAudio(samples) {
    if (!owwSession || !syncOwwScoring()) {
      owwSession?.reset();
      if (dismissMicArmed) dismissMic = createSampleRing(16000);
      dismissMicArmed = false;
      return;
    }
    rememberDismissMic(samples);
    wakeMic.push(samples);
    owwSession.queue(samples);
    drainOww();
  }

  function drainOww() {
    if (owwRunning) return;
    owwRunning = true;
    processOww().finally(() => {
      owwRunning = false;
      if (owwSession?.pendingLength() >= OWW_FRAME_SAMPLES && scoringLive()) drainOww();
    });
  }

  function openOwwListening(score, now, { barge = false } = {}) {
    if (barge) {
      log("info", `Wake: barge-in score ${score.toFixed(2)}`);
      wakeMachine.release();
    }
    abandonWhisperClip();
    if (!wakeMachine.acquire()) return false;
    log("info", `Wake: openWakeWord score ${score.toFixed(2)}`);
    owwSession?.reset();
    return showWakeListening("fast", now, { barge });
  }

  async function processOww() {
    if (!owwLoaded || !owwSession) return;
    if (!wakeListeners(wakeEngine).oww && !dismissModelLive()) return;
    while (owwSession.pendingLength() >= OWW_FRAME_SAMPLES) {
      watchWakeLock();
      if (!syncOwwScoring()) {
        owwSession.reset();
        wakeMachine.abortIfIdle({ phase, listening });
        return;
      }
      const frames = owwSession.takeFrames();
      for (const frame of frames) {
        const wakeOn = owwLive();
        if (!wakeOn && !dismissModelLive()) {
          owwSession.reset();
          return;
        }
        let score = null;
        try {
          score = await scoreWakeFrame(owwLoaded, owwSession.model(), frame, { classify: wakeOn });
        } catch (error) {
          log("warn", `Wake: openWakeWord failed (${error.message}). Using Whisper.`);
          wakeEngine = "whisper";
          owwLoaded = null;
          owwSession.reset();
          wakeMachine.release();
          syncWake();
          return;
        }
        const now = Date.now();
        if (await considerDismissOww(now)) return;
        if (!wakeOn || score == null) continue;
        const decision = owwSession.consider(score, now);
        if (decision.peak != null && decision.peak > 0.2) {
          log("debug", `Wake: openWakeWord peak ${decision.peak.toFixed(2)}`);
        }
        if (!decision.fire) continue;
        const whisperClip = !listening && (wakeClipUi || wakePeeking || wakeDraining || phase === "listening");
        const action = owwFireAction({
          listening,
          speaking: tts.isSpeaking(),
          phase,
          whisperClip,
        });
        if (action === "ignore") continue;
        if (action === "barge" && !allowBargeIn({
          score: decision.score,
          speaking: true,
          echoCancellation: micEchoCancel,
        })) continue;
        if (action === "wake" && wakeMachine.held() && !whisperClip) continue;
        if (whisperClip && wakeMachine.held()) {
          log("info", "Wake: openWakeWord took over the whisper clip.");
          wakeMachine.release();
        }
        if (openOwwListening(decision.score, now, { barge: action === "barge" })) {
          confirmOwwWake(decision.score);
        }
        return;
      }
    }
  }

  function drainWakeQueue() {
    if (wakeConfirming || wakeDraining || wakePeeking) return;
    const next = wakeQueue.shift();
    if (!next) return;
    wakeDraining = true;
    handleWakeClip(next).finally(() => {
      wakeDraining = false;
      drainWakeQueue();
    });
  }

  ipcMain.on("flip:wake-clip", (event, payload) => {
    if (event.sender !== recorder.webContents) return;
    if (!spottingNow()) return;
    const queued = enqueueWakeClip(wakeQueue, payload, WAKE_QUEUE_MAX);
    wakeQueue = queued.queue;
    if (queued.dropped) {
      log("info", "Wake: dropped the oldest clip because the listener queue was full.");
    }
    drainWakeQueue();
  });

  ipcMain.on("flip:oww-audio", (event, payload) => {
    if (event.sender !== recorder.webContents) return;
    if ((!wakeListeners(wakeEngine).oww && !dismissModelLive()) || !owwLoaded || !owwSession) return;
    if (!syncOwwScoring()) {
      owwSession.reset();
      wakeMachine.abortIfIdle({ phase, listening });
      return;
    }
    const samples = asInt16(payload?.pcm);
    if (!samples?.length) return;
    queueOwwAudio(Float32Array.from(samples));
  });

  ipcMain.on("flip:recorder-error", (_event, message) => {
    listening = false;
    wakeListenOpen = false;
    phase = "idle";
    wakeMachine.release();
    const text = String(message || "The microphone is not available.");
    log("error", text);
    sendState({ state: "idle", text });
  });

  ipcMain.on("flip:recorder-log", (_event, message) => {
    log("info", `Recorder: ${String(message).slice(0, 300)}`);
  });

  ipcMain.on("flip:echo-cancel", (event, on) => {
    if (event.sender !== recorder.webContents) return;
    micEchoCancel = Boolean(on);
    log("info", `Wake: echo cancellation ${micEchoCancel ? "on" : "off"}.`);
  });

  ipcMain.on("flip:wake-peek", (event, payload) => {
    if (event.sender !== recorder.webContents) return;
    considerWakePeek(payload);
  });

  ipcMain.on("flip:listen-silence", (event, silenceMs) => {
    if (event.sender !== recorder.webContents) return;
    if (!listening && !wakeClipUi) return;
    showThinkingPlaceholder(silenceMs);
  });

  ipcMain.on("flip:listen-speech", (event) => {
    if (event.sender !== recorder.webContents) return;
    if (!placeholderUi) return;
    if (!listening && !wakeClipUi) return;
    placeholderUi = false;
    phase = "listening";
    sendState({ state: "listening", text: "Listening…" });
  });

  ipcMain.on("flip:dismiss-clip", async (event, payload) => {
    if (event.sender !== recorder.webContents) return;
    const settings = getSettings();
    const dismiss = settings.voiceDismiss || {};
    const epoch = dismissEpoch;
    if (!voiceDismissActive({ enabled: dismiss.enabled !== false, paused: flipPaused, phase })) return;
    const samples = asInt16(payload?.pcm);
    const sampleRate = Number(payload?.sampleRate) || 16000;
    if (!samples || samples.length < 1600) return;
    const clipMs = (samples.length / sampleRate) * 1000;
    let text = "";
    try {
      text = await transcribePcm(samples, sampleRate, settings, { promptText: WHISPER_DISMISS_PROMPT });
    } catch {
      log("info", voiceDismissClipLog(clipMs, "", false));
      return;
    }
    const still = epoch === dismissEpoch && voiceDismissActive({
      enabled: dismiss.enabled !== false,
      paused: flipPaused,
      phase,
    });
    const decision = voiceDismissAction(text, {
      active: still,
      keywords: dismiss.keywords,
      clipMs,
    });
    log("info", voiceDismissClipLog(clipMs, text, decision.action === "dismiss"));
    if (decision.action !== "dismiss" || decision.saveAsk) return;
    applyVoiceDismiss(decision.keyword);
  });

  ipcMain.on("flip:audio-chunk", async (event, payload) => {
    if (event.sender !== recorder.webContents) return;
    if (!archiveOn || manualPause || flipPaused) return;
    const samples = asInt16(payload?.pcm);
    const sampleRate = Number(payload?.sampleRate) || 0;
    if (!samples || sampleRate < 8000 || samples.length > MAX_PCM_SAMPLES) return;
    try {
      await saveAudioChunk(samples, sampleRate);
    } catch (error) {
      log("error", `Could not save a mic chunk: ${error.message}`);
    }
  });

  ipcMain.on("flip:utterance", async (event, payload) => {
    const fromRecorder = event.sender === recorder.webContents;
    const samples = asInt16(payload?.pcm);
    log(
      "info",
      `Ask: utterance message (${fromRecorder ? "recorder" : "other window"}), ` +
      `reason=${payload?.reason || "?"}, reported=${payload?.samples}, ` +
      `bytes=${samples ? samples.length : 0}, peak=${payload?.peakRms}, rate=${payload?.sampleRate}.`,
    );
    if (!fromRecorder) return;
    if (flipPaused) {
      log("info", "Ask dropped because Flip is paused.");
      return;
    }
    const listenMine = listenGeneration;
    const sampleRate = Number(payload?.sampleRate) || 16000;
    if (!samples || samples.length === 0) {
      if (wakeListenOpen && listenMine === listenGeneration && reviewWakeQuestion("").action === "keep") {
        const remain = Math.max(500, wakeQuestionUntil - Date.now());
        beginListening(wakeMode, false, true, { force: true, waitMs: remain, preRoll: false });
        return;
      }
      const text = "The recording did not reach the answer step. Click Flip and try again.";
      log("error", text);
      sendState({ state: "idle", text });
      return;
    }
    if (samples.length > MAX_PCM_SAMPLES) {
      const text = "That question was too long. Click Flip and ask something shorter.";
      log("error", text);
      sendState({ state: "idle", text });
      return;
    }
    if (payload?.reason !== "nospeech") {
      const silence = Number(payload?.silenceMs);
      showThinkingPlaceholder(Number.isFinite(silence) ? silence : QUESTION_END_SILENCE_MS);
    }
    try {
      const result = await flow.submit({
        pcm: samples,
        sampleRate,
        peakRms: Number(payload?.peakRms) || 0,
        reason: payload?.reason || "unknown",
        reviewTranscript: wakeListenOpen ? reviewWakeQuestion : undefined,
      });
      if (listenMine !== listenGeneration) return;
      if (result?.action === "keep" && Date.now() < wakeQuestionUntil) {
        const remain = Math.max(500, wakeQuestionUntil - Date.now());
        beginListening(wakeMode, false, true, { force: true, waitMs: remain, preRoll: false });
        return;
      }
      listening = false;
      wakeListenOpen = false;
    } catch (error) {
      log("error", `Ask: ${error.stack || error.message}`);
      sendState({ state: "idle", text: spokenAskError(error?.message) });
    }
  });

  function readEnvFile() {
    try {
      return fsSync.readFileSync(ENV_PATH, "utf8");
    } catch {
      return "";
    }
  }

  function applyStartupSave(payload) {
    const checked = startupSettingsPatch(payload || {});
    if (!checked.ok) return checked;
    const changes = startupEnvChanges(payload?.keys);
    if (Object.keys(changes).length) {
      const next = mergeEnvText(readEnvFile(), changes);
      ensureParentDir(ENV_PATH);
      fsSync.writeFileSync(ENV_PATH, next);
      for (const [name, value] of Object.entries(changes)) {
        if (value == null || value === "") delete process.env[name];
        else process.env[name] = value;
      }
    }
    updateSettings(checked.patch);
    applyLogin(getSettings().startWithWindows !== false);
    setLogLevel(getSettings().logLevel);
    applyLiveAudioDevices();
    tray.refresh();
    log("info", "Startup settings saved.");
    return { ok: true, errors: [], ...startupSnapshot() };
  }

  function startupSnapshot() {
    const hidden = win.isDestroyed() || !win.isVisible();
    return startupPublicState(getSettings(), readEnvFile(), { characterMinimized: hidden });
  }

  function showCharacter() {
    if (win.isDestroyed()) return;
    win.showInactive();
    holdTopmost("show", { force: true });
  }

  async function runStartupControl(action) {
    const plan = startupControlPlan(action);
    if (!plan) return { ok: false, errors: ["Unknown control."] };
    if (plan.stopCharacter) await setFlipPaused(true);
    if (plan.showCharacter) await setFlipPaused(false);
    if (plan.toggleCharacter && !win.isDestroyed()) {
      if (win.isVisible()) win.hide();
      else showCharacter();
    }
    if (plan.hideCharacter && !win.isDestroyed()) win.hide();
    if (plan.showCharacter) showCharacter();
    if (plan.window === "hide") hideSettingsWindow();
    if (plan.quit) quit();
    return { ok: true, errors: [], ...startupSnapshot() };
  }

  ipcMain.handle("flip:startup-open-api-keys", async (_event, provider) => {
    const url = apiKeyPageUrl(provider);
    if (!url) return { ok: false, error: "That page is not available." };
    try {
      await shell.openExternal(url);
      return { ok: true };
    } catch {
      log("warn", "Could not open the API key page.");
      return { ok: false, error: "Could not open the browser." };
    }
  });

  ipcMain.handle("flip:startup-test-discord", async (_event, typed) => {
    const fresh = String(typed || "").trim();
    const saved = envValue(readEnvFile(), "DISCORD_WEBHOOK_URL") || String(process.env.DISCORD_WEBHOOK_URL || "").trim();
    const url = fresh || saved;
    const result = await sendDiscordWebhookTest(url);
    if (result.ok) log("info", "Discord webhook test succeeded.");
    else if (result.status) log("warn", `Discord webhook test failed (HTTP ${result.status}).`);
    else log("warn", "Discord webhook test failed.");
    return { ok: Boolean(result.ok), message: result.message || "", error: result.error || "" };
  });

  function listStartupMonitors() {
    const primaryId = screen.getPrimaryDisplay().id;
    const numbered = sortDisplays(screen.getAllDisplays().map((display) => ({
      id: display.id,
      primary: display.id === primaryId,
      bounds: display.bounds,
    })));
    const spoken = numberDisplays(numbered, getSettings().hiddenMonitorIds);
    return spoken.map(({ number, display, visible }) => ({
      id: String(display.id),
      number,
      width: display.bounds.width,
      height: display.bounds.height,
      bounds: {
        x: display.bounds.x,
        y: display.bounds.y,
        width: display.bounds.width,
        height: display.bounds.height,
      },
      isPrimary: Boolean(display.primary),
      visible,
    }));
  }

  ipcMain.handle("flip:startup-get-monitors", () => listStartupMonitors());
  ipcMain.handle("flip:startup-save-monitors", (_event, payload) => {
    const checked = hiddenIdsFromChoices(payload?.monitors);
    if (!checked.ok) return checked;
    updateSettings({ hiddenMonitorIds: checked.hiddenIds });
    log("info", "Monitor choices saved.");
    return { ok: true, monitors: listStartupMonitors() };
  });
  ipcMain.handle("flip:startup-identify-monitors", (_event, hiddenIds) => {
    const primaryId = screen.getPrimaryDisplay().id;
    const numbered = sortDisplays(screen.getAllDisplays().map((display) => ({
      id: display.id,
      primary: display.id === primaryId,
      bounds: display.bounds,
    })));
    const ids = Array.isArray(hiddenIds) ? hiddenIds : getSettings().hiddenMonitorIds;
    identifyMonitors(numberDisplays(numbered, ids));
    return { ok: true };
  });

  function applyLiveAudioDevices() {
    const settings = getSettings();
    sendRecorder({ type: "mic-device", deviceId: settings.audioInputDeviceId || "" });
    if (!win.isDestroyed()) {
      win.webContents.send("flip:audio-output", { deviceId: settings.audioOutputDeviceId || "" });
    }
  }

  ipcMain.handle("flip:startup-save-audio", (_event, payload) => {
    const checked = audioDeviceSavePatch(payload || {});
    if (!checked.ok) return checked;
    updateSettings(checked.patch);
    applyLiveAudioDevices();
    const settings = getSettings();
    const label = payload?.kind === "output"
      ? (settings.audioOutputDeviceLabel || "system default")
      : (settings.audioInputDeviceLabel || "system default");
    log("info", `Audio ${payload?.kind === "output" ? "output" : "input"}: ${label}.`);
    return { ok: true, ...startupSnapshot() };
  });
  ipcMain.handle("flip:audio-output-get", () => ({
    deviceId: getSettings().audioOutputDeviceId || "",
  }));

  ipcMain.handle("flip:startup-state", () => startupSnapshot());
  ipcMain.handle("flip:startup-save", (_event, payload) => {
    try {
      return applyStartupSave(payload);
    } catch (error) {
      log("error", "Could not save startup settings.");
      return { ok: false, errors: [error.message || "Could not save."] };
    }
  });
  ipcMain.handle("flip:startup-minimize", () => runStartupControl("minimize"));
  ipcMain.handle("flip:startup-quit", () => runStartupControl("close"));
  ipcMain.handle("flip:startup-start", async (_event, payload) => {
    try {
      const saved = applyStartupSave(payload);
      if (!saved.ok) return saved;
      return { ...saved, ...await runStartupControl("start") };
    } catch (error) {
      log("error", "Could not save startup settings.");
      return { ok: false, errors: [error.message || "Could not save."] };
    }
  });

  ipcMain.handle("flip:get-settings", () => getSettings());

  ipcMain.handle("flip:save-settings", (_event, patch) => {
    const previousModel = getSettings().qwenModel;
    const result = saveForm(patch || {});
    if (!result.ok) return result;
    placeCharacter();
    log("info", "Settings saved.");
    if (getSettings().qwenModel !== previousModel && getSettings().voice !== "kokoro") {
      qwen.stop();
      qwen.start({ user: true }).catch(() => {});
    }
    return { ok: true, errors: [] };
  });

  const micReady = await Promise.race([
    recorderReady,
    delay(8000).then(() => false),
  ]);
  if (stopped) return { cleanup, show() {} };
  if (!micReady) log("error", "The microphone window did not start within 8 seconds.");

  // Keep the archive off while the monitor numbers are on screen.
  sendRecorder({ type: "archive", paused: true, chunkMs: getSettings().recorder.audioChunkMs });
  applyLiveAudioDevices();
  prewarmSpeech(getSettings());
  const requestedEngine = getSettings().wake?.engine || "both";
  const owwReady = (requestedEngine === "whisper"
    ? Promise.resolve({ ok: false, reason: "" })
    : loadOpenWakeWord(fs)).then((loaded) => {
    const requested = getSettings().wake?.engine || "both";
    if (!loaded.ok) {
      wakeEngine = "whisper";
      if (requested !== "whisper" && loaded.reason) {
        log("warn", `Wake: openWakeWord unavailable (${loaded.reason}). Using Whisper.`);
      }
      return;
    }
    owwLoaded = loaded;
    const wake = getSettings().wake;
    owwSession = createOwwSession({
      embeddingCount: loaded.embeddingCount,
      threshold: wake.owwThreshold,
      patience: wake.owwPatience,
      cooldownMs: wake.owwCooldownMs,
    });
    owwScoring = false;
    wakeEngine = resolveWakeEngine(requested, true);
    log("info", `Wake: openWakeWord ready (${loaded.embeddingCount} embeddings).`);
    const dismissHeads = ["stop", "done"].filter((word) => loaded.dismiss?.[word]);
    if (dismissHeads.length === 2) {
      log("info", "Voice dismiss: openWakeWord ready (stop, done).");
    } else {
      log("warn", "Voice dismiss: openWakeWord models missing. Using Whisper.");
    }
  }).catch((error) => {
    wakeEngine = "whisper";
    log("warn", `Wake: openWakeWord unavailable (${error.message}). Using Whisper.`);
  });
  owwReady.then(() => syncWake()).catch(() => {});

  const numbered = visibleMonitors(sortDisplays(screen.getAllDisplays()), getSettings().hiddenMonitorIds);
  log("info", `Monitors: ${formatMonitorList(numbered) || "none"}.`);
  log("info", `Flashing monitor numbers: ${numbered.map((item) => item.number).join(", ") || "none"}.`);
  await flashMonitors(numbered);
  if (stopped) return { cleanup, show() {} };

  await character.ready;
  if (stopped || win.isDestroyed()) return { cleanup, show() {} };
  placeCharacter();
  win.showInactive();
  setMousePassThrough(true);
  holdTopmost("show", { force: true });
  watchTopmost();
  sendMode();
  syncWake();
  log("info", "Flip is on screen.");
  if (getSettings().voice !== "kokoro") qwen.start().catch(() => {});
  tts.startCredits();
  pruneStoredHistory().catch((error) => log("error", `Could not prune question history: ${error.message}`));

  stopRetention = startRetentionLoop();

  const loop = async () => {
    if (stopped) return;
    const started = Date.now();
    try {
      const settings = getSettings();
      const paused = manualPause || flipPaused;
      archiveOn = !paused;
      sendRecorder({ type: "archive", paused, chunkMs: settings.recorder.audioChunkMs });
      if (shouldTakeBackgroundShots(settings, { paused, busy: Boolean(captureInFlight) })) {
        captureInFlight = saveSnapshots(settings).finally(() => {
          captureInFlight = null;
        });
        const saved = await withTimeout(
          captureInFlight,
          8000,
          "A screenshot took too long and was skipped.",
        );
        if (saved === 0 && !emptyShotsWarned) {
          emptyShotsWarned = true;
          log("warn", "A background screenshot came back empty. On Windows, check that screen capture is allowed.");
        }
      }
    } catch (error) {
      if (error.message !== loopError) {
        loopError = error.message;
        log("error", `Background loop: ${error.message}`);
      }
    }
    if (stopped) return;
    const wait = Math.max(250, getSettings().recorder.intervalMs - (Date.now() - started));
    loopTimer = setTimeout(loop, wait);
  };
  loopTimer = setTimeout(loop, 400);

  try {
    openSettingsWindow();
  } catch (error) {
    log("error", `Could not open the startup window: ${error.message}`);
  }

  return {
    cleanup,
    isRecording: () => screenRecording,
    finalizeRecording: () => stopScreenRecording(),
    show() {
      if (win.isDestroyed()) return;
      win.showInactive();
      holdTopmost("show", { force: true });
    },
    openSettings() {
      openSettingsWindow();
    },
    stopVoice() {
      qwen.stop();
    },
  };
}
