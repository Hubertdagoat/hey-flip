/**
 * The startup window. Closing it does not quit Flip.
 * The icon path is added by the Electron window, not here.
 */

import { audioSettingsFromPayload } from "./audio-devices.js";
import { CLAUDE_MODELS, GROK_MODELS, QA_PROVIDERS } from "./qa-provider.js";

export function startupWindowOptions() {
  return {
    width: 1160,
    height: 820,
    center: true,
    show: false,
    resizable: false,
    autoHideMenuBar: true,
    title: "Flip",
    backgroundColor: "#14151c",
  };
}

/**
 * Preferences from the startup panel. Only these fields are patched,
 * so playbackRate, graphics, and the rest of settings.json stay put.
 * voiceSpeed 1.2 is the default and is a no-op for the spoken voice.
 * logLevel is not on the panel. A payload that omits it leaves the saved level alone.
 * A payload that still sends a real level is applied, for older callers.
 */
export function startupSettingsPatch(payload = {}) {
  const errors = [];
  const startWithWindows = Boolean(payload.startWithWindows);
  const speed = Number(payload.voiceSpeed);
  const voiceSpeed = [0.8, 0.9, 1, 1.1, 1.2, 1.3, 1.4, 1.5].find((item) => Math.abs(item - speed) < 0.001);
  if (voiceSpeed == null) errors.push("Pick a voice speed from the list.");
  const patch = { startWithWindows, voiceSpeed };
  if (payload.logLevel != null && String(payload.logLevel).trim() !== "") {
    const logLevel = String(payload.logLevel).trim().toLowerCase();
    if (!["error", "warn", "info", "debug"].includes(logLevel)) errors.push("Pick a log level.");
    else patch.logLevel = logLevel;
  }
  if (payload.qaProvider != null) {
    const raw = String(payload.qaProvider).trim().toLowerCase();
    const qaProvider = raw === "" || raw === "null" ? "none" : raw;
    if (!QA_PROVIDERS.includes(qaProvider)) errors.push("Pick Claude or Grok API, or leave both off.");
    else patch.qaProvider = qaProvider;
  }
  if (payload.claudeModel != null && String(payload.claudeModel).trim() !== "") {
    const claudeModel = String(payload.claudeModel).trim();
    if (!CLAUDE_MODELS.includes(claudeModel)) errors.push("Pick a Claude model.");
    else patch.claudeModel = claudeModel;
  }
  if (payload.grokModel != null && String(payload.grokModel).trim() !== "") {
    const grokModel = String(payload.grokModel).trim();
    if (!GROK_MODELS.includes(grokModel)) errors.push("Pick a Grok model.");
    else patch.grok = { model: grokModel, fast: grokModel, hard: grokModel };
  }
  if (errors.length) return { ok: false, errors, patch: null };
  return {
    ok: true,
    errors: [],
    patch: { ...patch, ...audioSettingsFromPayload(payload) },
  };
}

/** What each Controls button does. The titlebar X is not one of these. */
export function startupControlPlan(action) {
  if (action === "minimize") {
    return {
      window: null,
      quit: false,
      showCharacter: false,
      hideCharacter: false,
      toggleCharacter: true,
      stopCharacter: false,
      save: false,
    };
  }
  if (action === "close") {
    return { window: null, quit: false, showCharacter: false, hideCharacter: true, stopCharacter: true, save: false };
  }
  if (action === "start") {
    return { window: null, quit: false, showCharacter: true, hideCharacter: false, stopCharacter: false, save: true };
  }
  return null;
}

/** What each key field shows. The value is never the secret. Saved is the placeholder. */
export function keyFieldView(flags = {}) {
  const placeholder = (present) => (present ? "Saved" : "");
  return {
    anthropic: { value: "", placeholder: placeholder(flags.hasClaudeKey) },
    elevenlabs: { value: "", placeholder: placeholder(flags.hasElevenLabsKey) },
    xai: { value: "", placeholder: placeholder(flags.hasXaiKey) },
    discord: { value: "", placeholder: placeholder(flags.hasDiscordWebhook) },
  };
}

export const API_KEY_PAGES = {
  anthropic: "https://platform.claude.com/settings/keys",
  elevenlabs: "https://elevenlabs.io/app/api/api-keys",
  xai: "https://console.x.ai/team/default/api-keys",
};

/** Official key page for a known provider. Anything else is refused. */
export function apiKeyPageUrl(provider) {
  const key = String(provider ?? "").trim().toLowerCase();
  return API_KEY_PAGES[key] || "";
}

export const STARTUP_CHANNELS = {
  state: "flip:startup-state",
  save: "flip:startup-save",
  minimize: "flip:startup-minimize",
  quit: "flip:startup-quit",
  start: "flip:startup-start",
  testDiscord: "flip:startup-test-discord",
  monitors: "flip:startup-get-monitors",
  saveMonitors: "flip:startup-save-monitors",
  identifyMonitors: "flip:startup-identify-monitors",
  saveAudio: "flip:startup-save-audio",
  openApiKeys: "flip:startup-open-api-keys",
};
