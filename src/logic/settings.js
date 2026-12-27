/**
 * Default settings and the rules for merging a user's settings.json.
 *
 * Missing keys are filled in, so an older file keeps working when Flip
 * gains a setting. Invalid values fall back to the default and produce a
 * warning instead of crashing.
 *
 * The system prompt is not a setting. It lives in claude-messages.js.
 */

import { normalizeSpeechDevice } from "./stt-plan.js";

export const EFFORTS = ["low", "medium", "high", "xhigh", "max"];
export const THINKING_MODES = ["between_tools", "adaptive"];
export const STT_ENGINES = ["transformers", "whisper.cpp"];
export const STT_DEVICES = ["auto", "gpu", "cpu"];
export const TTS_ENGINES = ["kokoro", "windows-sapi"];
export const TTS_PROVIDERS = ["auto", "elevenlabs", "kokoro"];
export const KOKORO_VOICES = ["af_heart", "af_bella", "af_nicole", "af_sky"];
export const SPOKEN_VOICES = ["serena", "kokoro"];
export const QWEN_MODELS = ["0.6B", "1.7B"];
export const QWEN_SPEAKERS = ["Aiden", "Ryan", "Serena"];
export const VOICE_SPEEDS = [0.8, 0.9, 1, 1.1, 1.2, 1.3, 1.4, 1.5];
export const LOG_LEVELS = ["error", "warn", "info", "debug"];
export const QA_PROVIDERS = ["none", "grok", "claude"];
export const CLAUDE_MODELS = ["claude-haiku-5-5", "claude-sonnet-5-5"];
export const GROK_MODELS = [
  "grok-4.3",
  "grok-4.20-0309-non-reasoning",
  "grok-4.20-0309-reasoning",
  "grok-4.5",
  "grok-4.6",
  "grok-4.7",
];
export const GROK_EFFORTS = ["none", "low", "medium", "high", "xhigh"];

/** Title-case speaker, or "" when the text is not one of the three. */
export function qwenSpeakerName(value) {
  const text = typeof value === "string" ? value.trim() : "";
  return QWEN_SPEAKERS.find((name) => name.toLowerCase() === text.toLowerCase()) || "";
}

export const DEFAULT_SETTINGS = {
  notes: [
    "This file is Flip's control panel. Save it, then ask a new question.",
    "You do not need to restart for the model, the monitor number, or the speech device.",
    "Restart Flip after changing stt.engine or graphics.disableHardwareAcceleration.",
    "Monitor 1 is the primary screen. The others are numbered left to right, then top to bottom. Flip flashes the numbers when it starts.",
    "The API key does not go here. It goes in the .env file.",
  ],
  // none until the user turns Claude or Grok API on under API Selection.
  qaProvider: "none",
  claudeModel: "claude-sonnet-5-5",
  grok: {
    model: "grok-4.3",
    fast: "grok-4.3",
    hard: "grok-4.3",
    // none is only valid on grok-4.3. Fast uses it so the voice starts sooner.
    effort: { fast: "none", hard: "low" },
  },
  model: "claude-sonnet-5-5",
  models: {
    fast: "claude-haiku-5-5",
    hard: "claude-sonnet-5-5",
    // Haiku rejects between_tools. Fast sends thinking.type disabled.
    thinking: { fast: "off", hard: "between_tools" },
    effort: { fast: "off", hard: "low" },
    // Fast has room past a thinking block so the spoken sentence still fits.
    maxTokens: { fast: 2048, hard: 1200 },
    // Web search spends tokens on tool blocks before the sentence. The prompt keeps it short.
    maxTokensSearch: { fast: 2048, hard: 2048 },
    // USD per million tokens. webSearchPerThousand is USD per 1,000 searches.
    // Haiku's long* prices apply when input + cache tokens are over 100,000.
    prices: {
      "claude-haiku-5-5": {
        input: 0.1,
        output: 0.5,
        cacheWrite: 0.125,
        cacheWrite1h: 0.2,
        cacheRead: 0.01,
        longContextTokens: 100000,
        longInput: 0.5,
        longOutput: 2.5,
        longCacheWrite: 0.625,
        longCacheWrite1h: 1,
        longCacheRead: 0.05,
      },
      "claude-sonnet-5-5": {
        input: 2,
        output: 10,
        cacheWrite: 2.5,
        cacheWrite1h: 4,
        cacheRead: 0.1,
      },
      webSearchPerThousand: 10,
    },
  },
  // First launch after this setting exists turns the login item on.
  startWithWindows: true,
  // Spoken xAI speed. 1.2 is the default and stays there until you pick another.
  voiceSpeed: 1.2,
  // error, warn, info, or debug. info hides debug lines.
  logLevel: "info",
  // Electron display ids Flip must not capture. Empty means every screen.
  hiddenMonitorIds: [],
  // Empty means the Windows default. Labels survive a USB replug that changes the id.
  audioInputDeviceId: "",
  audioInputDeviceLabel: "",
  audioOutputDeviceId: "",
  audioOutputDeviceLabel: "",
  apiVersion: "2026-10-21",
  maxTokens: 1500,
  // low is faster. medium and high think longer. See the README.
  effort: "low",
  // between_tools skips the long thinking step before the answer.
  thinking: "between_tools",
  characterMonitor: 1,
  // null until you drag Flip. A saved position is used on the next launch.
  windowPosition: null,
  vadSilenceMs: 1000,
  vadThreshold: 0.02,
  vadMaxUtteranceMs: 45000,
  capture: {
    maxLongEdge: 1920,
    jpegQuality: 80,
  },
  recorder: {
    intervalMs: 3000,
    audioChunkMs: 30000,
    maxLongEdge: 1280,
    jpegQuality: 55,
    activeMinutes: 30,
    recycleMinutes: 60,
    // Background shots and mouse-chosen questions skip these. A named monitor is still captured.
    skipMonitors: [2],
    // Off: the archive loop keeps mic chunks and does not take screenshots.
    screenshots: false,
  },
  retention: {
    maxAgeHours: 48,
  },
  stt: {
    // "transformers" uses the GPU when it can. "whisper.cpp" is an optional external program.
    engine: "transformers",
    model: "onnx-community/whisper-small.en",
    // auto tries the GPU, then the small CPU model. gpu and cpu skip that choice.
    device: "auto",
    // Speech is English only. English-only model names (ending in .en) ignore this.
    language: "en",
    whisperCppExe: "",
    whisperCppModel: "",
  },
  tts: {
    // kokoro is the local female voice. windows-sapi is the built-in Windows voice.
    engine: "kokoro",
    voice: "af_heart",
    // Kokoro speed. 1 is normal. 0.5 is slower, 2 is faster.
    speed: 1,
    // Windows voice speed, used only when tts.engine is windows-sapi.
    rate: 0,
    // auto tries xAI, then ElevenLabs, then Kokoro. kokoro keeps the current Qwen or Kokoro path.
    provider: "auto",
    xai: {
      voiceId: "liora",
      language: "en",
      speed: 1.2,
      sampleRate: 24000,
      bitRate: 128000,
      optimizeStreamingLatency: 1,
    },
    elevenlabs: {
      model: "eleven_flash_v2_5",
      // Brian, a premade voice that works on the free plan.
      voiceId: "nPczCjzI2devNBz1zQrb",
      // Posh is a library voice. It needs a paid plan.
      voicePresets: [
        { name: "Brian", voiceId: "nPczCjzI2devNBz1zQrb" },
        { name: "Posh", voiceId: "3Drdg7QWqr45nZmYpXRP" },
      ],
      // Passed as voice_settings.speed.
      speed: 1,
      // Extra pitch-preserving speed on the samples before they play. 1 leaves them alone.
      playbackRate: 1,
      // How long to wait for the first audio bytes of one request.
      firstByteMs: 3000,
    },
  },
  webSearch: {
    maxUses: 3,
  },
  graphics: {
    // Turn this on and restart if Flip is a black box instead of a see-through window.
    disableHardwareAcceleration: false,
  },
  // Tray switch. On means Flip listens for "Hey Flip" while he is idle.
  wakeListen: true,
  wake: {
    // RMS to lift quiet speech toward. Fan noise under the noise floor is not boosted.
    gainTarget: 0.08,
    // Lower hears quieter speech. This is the wake detector only, not the question VAD.
    vadThreshold: 0.012,
    preRollMs: 400,
    overlapMs: 1000,
    // Debug lines with the wake transcript. Set false to stop writing them.
    logTranscripts: true,
    // oww is the always-on model. whisper is the transcript listener.
    // both keeps both on, and whichever hears the phrase first wakes.
    engine: "both",
    owwThreshold: 0.9,
    owwPatience: 1,
    owwCooldownMs: 2000,
  },
  // serena here is the Qwen engine. Kokoro speaks when Qwen is off or not ready.
  voice: "serena",
  // How long the listener waits for Qwen before the sentence is Kokoro.
  qwenFirstAudioMs: 4000,
  // Qwen size. 0.6B is the default. 1.7B is the larger voice.
  qwenModel: "0.6B",
  // Qwen speaker. Missing on older settings.json files, which then use Aiden.
  qwenSpeaker: "Aiden",
  voiceDismiss: {
    enabled: true,
    keywords: ["done", "stop"],
    // both runs the stop/done models and the Whisper clip. The first hit wins.
    engine: "both",
    owwThreshold: 0.9,
    owwPatience: 2,
    owwCooldownMs: 1500,
  },
};

const KNOWN_KEYS = new Set(Object.keys(DEFAULT_SETTINGS));
/** Old wake-word fields from "hey flip fast" / "hey flip hard". Ignored on load. */
const LEGACY_WAKE_KEYS = new Set([
  "wakeFast",
  "wakeHard",
  "wakePhraseFast",
  "wakePhraseHard",
  "heyFlipFast",
  "heyFlipHard",
  "wakePhrases",
  "fastWake",
  "hardWake",
  "wakeWordFast",
  "wakeWordHard",
  "wakeWords",
]);

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function pickString(value, fallback) {
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

function pickDeviceField(value) {
  return typeof value === "string" ? value.trim().slice(0, 512) : "";
}

function pickInt(value, fallback, min, max) {
  const number = Number(value);
  if (!Number.isInteger(number)) return fallback;
  if (number < min || number > max) return fallback;
  return number;
}

function pickSpeed(value, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  const rounded = Math.round(number * 100) / 100;
  if (rounded < 0.5 || rounded > 2) return fallback;
  return rounded;
}

function pickWordList(value, fallback, present) {
  if (!present) return clone(fallback);
  if (!Array.isArray(value)) return clone(fallback);
  const words = [];
  for (const item of value) {
    const word = String(item || "").toLowerCase().replace(/[^a-z]/g, "");
    if (!word || words.includes(word)) continue;
    words.push(word);
  }
  return words.length ? words : clone(fallback);
}

function pickMonitorNumbers(value, fallback, present, warnings) {
  if (!present) return clone(fallback);
  if (!Array.isArray(value)) {
    warnings.push(`recorder.skipMonitors is not a list. Using ${fallback.join(", ") || "none"}.`);
    return clone(fallback);
  }
  const numbers = [];
  for (const item of value) {
    const number = Number(item);
    if (!Number.isInteger(number) || number < 1 || number > 12) continue;
    if (!numbers.includes(number)) numbers.push(number);
  }
  return numbers;
}

function pickNumber(value, fallback, min, max) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  if (number < min || number > max) return fallback;
  return number;
}

function pickVoiceSpeed(value, fallback, warnings) {
  if (value == null || value === "") return fallback;
  const number = Number(value);
  const match = VOICE_SPEEDS.find((speed) => Math.abs(speed - number) < 0.001);
  if (match == null) {
    warnings.push(`voiceSpeed "${value}" is not a listed speed. Using ${fallback}.`);
    return fallback;
  }
  return match;
}

function pickLogLevel(value, fallback, warnings) {
  if (value == null || value === "") return fallback;
  const level = String(value).trim().toLowerCase();
  if (!LOG_LEVELS.includes(level)) {
    warnings.push(`logLevel "${value}" is not error, warn, info, or debug. Using ${fallback}.`);
    return fallback;
  }
  return level;
}

function pickHiddenMonitorIds(value) {
  if (!Array.isArray(value)) return [];
  const ids = [];
  for (const item of value) {
    const id = String(item ?? "").trim();
    if (!id || ids.includes(id)) continue;
    ids.push(id);
  }
  return ids;
}

function pickEnum(value, allowed, fallback) {
  return allowed.includes(value) ? value : fallback;
}

function pickBool(value, fallback) {
  return typeof value === "boolean" ? value : fallback;
}

function speechDevice(sttSource, fallback) {
  if (!sttSource || !("device" in sttSource)) return { device: fallback, warning: "" };
  const picked = normalizeSpeechDevice(sttSource.device);
  if (!picked.mapped) return { device: picked.device, warning: "" };
  const raw = String(sttSource.device || "").trim();
  if (raw.toLowerCase() === "dml" || raw.toLowerCase() === "cuda" || raw.toLowerCase() === "webgpu") {
    return { device: "gpu", warning: `stt.device "${raw}" is now "gpu".` };
  }
  return { device: "auto", warning: `stt.device "${raw}" is not auto, gpu, or cpu. Using auto.` };
}

function mergePrices(source, defaults) {
  const prices = {};
  const over = source && typeof source === "object" ? source : {};
  for (const [model, table] of Object.entries(defaults)) {
    if (model === "webSearchPerThousand") continue;
    prices[model] = mergePriceTable(table, over[model]);
  }
  for (const [model, table] of Object.entries(over)) {
    if (model === "webSearchPerThousand" || prices[model] || !table || typeof table !== "object") continue;
    prices[model] = mergePriceTable({}, table);
  }
  const listed = Number(over.webSearchPerThousand);
  prices.webSearchPerThousand = Number.isFinite(listed) && listed >= 0
    ? listed
    : defaults.webSearchPerThousand;
  return prices;
}

function mergePriceTable(base, over) {
  const next = { ...base };
  if (!over || typeof over !== "object") return next;
  for (const [key, value] of Object.entries(over)) {
    const number = Number(value);
    if (Number.isFinite(number) && number >= 0) next[key] = number;
  }
  return next;
}

function pickKnob(value, allowed, fallback) {
  if (value == null || value === "") return fallback;
  if (value === "off") return "off";
  return allowed.includes(value) ? value : fallback;
}

function isPosition(value) {
  return value && Number.isFinite(value.x) && Number.isFinite(value.y);
}

/**
 * @returns {{ settings: object, warnings: string[] }}
 */
export function mergeSettings(user) {
  const source = user && typeof user === "object" ? user : {};
  const warnings = [];
  const defaults = DEFAULT_SETTINGS;

  const effort = pickEnum(source.effort, EFFORTS, defaults.effort);
  if ("effort" in source && effort !== source.effort) {
    warnings.push(`effort "${source.effort}" is not a known level. Using ${effort}.`);
  }
  const thinking = pickEnum(source.thinking, THINKING_MODES, defaults.thinking);
  if ("thinking" in source && thinking !== source.thinking) {
    warnings.push(`thinking "${source.thinking}" is not supported. Using ${thinking}.`);
  }

  const sttSource = source.stt && typeof source.stt === "object" ? source.stt : {};
  const ttsSource = source.tts && typeof source.tts === "object" ? source.tts : {};
  const captureSource = source.capture && typeof source.capture === "object" ? source.capture : {};
  const recorderSource = source.recorder && typeof source.recorder === "object" ? source.recorder : {};
  const searchSource = source.webSearch && typeof source.webSearch === "object" ? source.webSearch : {};
  const graphicsSource = source.graphics && typeof source.graphics === "object" ? source.graphics : {};
  const wakeSource = source.wake && typeof source.wake === "object" ? source.wake : {};
  const retentionSource = source.retention && typeof source.retention === "object" ? source.retention : {};
  const dismissSource = source.voiceDismiss && typeof source.voiceDismiss === "object" ? source.voiceDismiss : {};

  const sttEngine = pickEnum(sttSource.engine, STT_ENGINES, defaults.stt.engine);
  if ("engine" in sttSource && sttEngine !== sttSource.engine) {
    warnings.push(`stt.engine "${sttSource.engine}" is not known. Using ${sttEngine}.`);
  }
  const sttDevicePick = speechDevice(sttSource, defaults.stt.device);
  if (sttDevicePick.warning) warnings.push(sttDevicePick.warning);
  const ttsEngine = pickEnum(ttsSource.engine, TTS_ENGINES, defaults.tts.engine);
  if ("engine" in ttsSource && ttsEngine !== ttsSource.engine) {
    warnings.push(`tts.engine "${ttsSource.engine}" is not known. Using ${ttsEngine}.`);
  }
  let ttsVoice = typeof ttsSource.voice === "string" ? ttsSource.voice.trim() : "";
  if (ttsEngine === "kokoro") {
    if (!ttsVoice) ttsVoice = defaults.tts.voice;
    else if (!KOKORO_VOICES.includes(ttsVoice)) {
      warnings.push(`tts.voice "${ttsVoice}" is not a Kokoro voice. Using ${defaults.tts.voice}.`);
      ttsVoice = defaults.tts.voice;
    }
  }
  const spokenVoice = pickEnum(
    typeof source.voice === "string" ? source.voice.trim().toLowerCase() : "",
    SPOKEN_VOICES,
    defaults.voice,
  );
  if ("voice" in source && source.voice != null && source.voice !== "" && spokenVoice !== String(source.voice).trim().toLowerCase()) {
    warnings.push(`voice "${source.voice}" is not serena or kokoro. Using ${spokenVoice}.`);
  }
  const qwenModel = pickEnum(
    typeof source.qwenModel === "string" ? source.qwenModel.trim() : "",
    QWEN_MODELS,
    defaults.qwenModel,
  );
  if ("qwenModel" in source && source.qwenModel != null && source.qwenModel !== "" && qwenModel !== String(source.qwenModel).trim()) {
    warnings.push(`qwenModel "${source.qwenModel}" is not 0.6B or 1.7B. Using ${qwenModel}.`);
  }
  const namedSpeaker = qwenSpeakerName(source.qwenSpeaker);
  const qwenSpeaker = namedSpeaker || defaults.qwenSpeaker;
  if ("qwenSpeaker" in source && source.qwenSpeaker != null && source.qwenSpeaker !== "" && !namedSpeaker) {
    warnings.push(`qwenSpeaker "${source.qwenSpeaker}" is not Aiden, Ryan, or Serena. Using ${qwenSpeaker}.`);
  }
  const qwenFirstAudioMs = pickInt(source.qwenFirstAudioMs, defaults.qwenFirstAudioMs, 1000, 20000);
  if ("qwenFirstAudioMs" in source && qwenFirstAudioMs !== Number(source.qwenFirstAudioMs)) {
    warnings.push(`qwenFirstAudioMs "${source.qwenFirstAudioMs}" should be between 1000 and 20000. Using ${qwenFirstAudioMs}.`);
  }
  const ttsSpeed = pickSpeed(ttsSource.speed, defaults.tts.speed);
  if ("speed" in ttsSource && ttsSpeed !== Number(ttsSource.speed)) {
    warnings.push(`tts.speed "${ttsSource.speed}" should be between 0.5 and 2. Using ${ttsSpeed}.`);
  }
  const elevenSource = ttsSource.elevenlabs && typeof ttsSource.elevenlabs === "object" ? ttsSource.elevenlabs : {};
  const xaiSource = ttsSource.xai && typeof ttsSource.xai === "object" ? ttsSource.xai : {};
  const xaiVoice = typeof xaiSource.voiceId === "string" && xaiSource.voiceId.trim()
    ? xaiSource.voiceId.trim()
    : defaults.tts.xai.voiceId;
  const xaiSpeed = pickNumber(xaiSource.speed, defaults.tts.xai.speed, 0.7, 1.2);
  if ("speed" in xaiSource && xaiSpeed !== Number(xaiSource.speed)) {
    warnings.push(`tts.xai.speed "${xaiSource.speed}" should be between 0.7 and 1.2. Using ${xaiSpeed}.`);
  }
  const ttsProvider = pickEnum(ttsSource.provider, TTS_PROVIDERS, defaults.tts.provider);
  if ("provider" in ttsSource && ttsProvider !== ttsSource.provider) {
    warnings.push(`tts.provider "${ttsSource.provider}" is not auto, elevenlabs, or kokoro. Using ${ttsProvider}.`);
  }
  const elevenSpeed = pickNumber(elevenSource.speed, defaults.tts.elevenlabs.speed, 0.7, 1.2);
  if ("speed" in elevenSource && elevenSpeed !== Number(elevenSource.speed)) {
    warnings.push(`tts.elevenlabs.speed "${elevenSource.speed}" should be between 0.7 and 1.2. Using ${elevenSpeed}.`);
  }
  const playbackRate = pickNumber(elevenSource.playbackRate, defaults.tts.elevenlabs.playbackRate, 0.5, 2);
  if ("playbackRate" in elevenSource && playbackRate !== Number(elevenSource.playbackRate)) {
    warnings.push(`tts.elevenlabs.playbackRate "${elevenSource.playbackRate}" should be between 0.5 and 2. Using ${playbackRate}.`);
  }
  const firstByteMs = pickInt(elevenSource.firstByteMs, defaults.tts.elevenlabs.firstByteMs, 1500, 10000);
  if ("firstByteMs" in elevenSource && firstByteMs !== Number(elevenSource.firstByteMs)) {
    warnings.push(`tts.elevenlabs.firstByteMs "${elevenSource.firstByteMs}" should be between 1500 and 10000. Using ${firstByteMs}.`);
  }
  const elevenVoice = typeof elevenSource.voiceId === "string" && elevenSource.voiceId.trim()
    ? elevenSource.voiceId.trim()
    : defaults.tts.elevenlabs.voiceId;
  const elevenModel = typeof elevenSource.model === "string" && elevenSource.model.trim()
    ? elevenSource.model.trim()
    : defaults.tts.elevenlabs.model;
  const elevenPresets = Array.isArray(elevenSource.voicePresets) && elevenSource.voicePresets.length
    ? elevenSource.voicePresets
        .filter((item) => item && typeof item.voiceId === "string" && item.voiceId.trim())
        .map((item) => ({
          name: typeof item.name === "string" && item.name.trim() ? item.name.trim() : item.voiceId.trim(),
          voiceId: item.voiceId.trim(),
        }))
    : clone(defaults.tts.elevenlabs.voicePresets);

  const modelsSource = source.models && typeof source.models === "object" ? source.models : {};
  const hardModel = pickString(modelsSource.hard, pickString(source.model, defaults.models.hard));
  const fastModel = pickString(modelsSource.fast, defaults.models.fast);
  const prices = mergePrices(modelsSource.prices, defaults.models.prices);
  const thinkingSource = modelsSource.thinking && typeof modelsSource.thinking === "object" ? modelsSource.thinking : {};
  const effortSource = modelsSource.effort && typeof modelsSource.effort === "object" ? modelsSource.effort : {};
  const fastThinking = pickKnob(thinkingSource.fast, THINKING_MODES, defaults.models.thinking.fast);
  const hardThinking = pickKnob(thinkingSource.hard, THINKING_MODES, defaults.models.thinking.hard);
  const fastEffort = pickKnob(effortSource.fast, EFFORTS, defaults.models.effort.fast);
  const hardEffort = pickKnob(effortSource.hard, EFFORTS, defaults.models.effort.hard);
  const tokenSource = modelsSource.maxTokens && typeof modelsSource.maxTokens === "object" ? modelsSource.maxTokens : {};
  let fastTokens = pickInt(tokenSource.fast, defaults.models.maxTokens.fast, 64, 4096);
  if (fastTokens < 1024) {
    warnings.push(`models.maxTokens.fast ${fastTokens} is below 1024. Using ${defaults.models.maxTokens.fast}.`);
    fastTokens = defaults.models.maxTokens.fast;
  }
  const hardTokens = pickInt(tokenSource.hard, defaults.models.maxTokens.hard, 64, 4096);
  const searchTokenSource = modelsSource.maxTokensSearch && typeof modelsSource.maxTokensSearch === "object"
    ? modelsSource.maxTokensSearch
    : {};
  let fastSearchTokens = pickInt(searchTokenSource.fast, defaults.models.maxTokensSearch.fast, 64, 8192);
  if (fastSearchTokens < 1024) {
    warnings.push(`models.maxTokensSearch.fast ${fastSearchTokens} is below 1024. Using ${defaults.models.maxTokensSearch.fast}.`);
    fastSearchTokens = defaults.models.maxTokensSearch.fast;
  }
  const hardSearchTokens = pickInt(searchTokenSource.hard, defaults.models.maxTokensSearch.hard, 64, 8192);
  if ("fast" in thinkingSource && fastThinking !== thinkingSource.fast) {
    warnings.push(`models.thinking.fast "${thinkingSource.fast}" is not supported. Using ${fastThinking}.`);
  }
  if ("hard" in thinkingSource && hardThinking !== thinkingSource.hard) {
    warnings.push(`models.thinking.hard "${thinkingSource.hard}" is not supported. Using ${hardThinking}.`);
  }

  const rawProvider = source.qaProvider == null ? "" : String(source.qaProvider).trim().toLowerCase();
  const qaProvider = rawProvider === "" || rawProvider === "null"
    ? defaults.qaProvider
    : pickEnum(rawProvider, QA_PROVIDERS, defaults.qaProvider);
  if ("qaProvider" in source && source.qaProvider != null && String(source.qaProvider).trim() !== "" && qaProvider !== rawProvider && rawProvider !== "null") {
    warnings.push(`qaProvider "${source.qaProvider}" is not none, grok, or claude. Using ${qaProvider}.`);
  }
  const claudeModel = pickEnum(
    typeof source.claudeModel === "string" ? source.claudeModel.trim() : "",
    CLAUDE_MODELS,
    defaults.claudeModel,
  );
  if ("claudeModel" in source && source.claudeModel != null && source.claudeModel !== "" && claudeModel !== String(source.claudeModel).trim()) {
    warnings.push(`claudeModel "${source.claudeModel}" is not a Flip Claude model. Using ${claudeModel}.`);
  }
  const grokSource = source.grok && typeof source.grok === "object" ? source.grok : {};
  const grokEffortSource = grokSource.effort && typeof grokSource.effort === "object" ? grokSource.effort : {};
  const grokModel = pickEnum(
    typeof grokSource.model === "string" ? grokSource.model.trim() : (typeof source.grokModel === "string" ? source.grokModel.trim() : ""),
    GROK_MODELS,
    defaults.grok.model,
  );
  if (("model" in grokSource && grokSource.model) || source.grokModel) {
    const rawGrok = String(grokSource.model || source.grokModel || "").trim();
    if (rawGrok && grokModel !== rawGrok) {
      warnings.push(`grok.model "${rawGrok}" is not a listed Grok model. Using ${grokModel}.`);
    }
  }
  const grokFast = pickString(grokSource.fast, grokModel);
  const grokHard = pickString(grokSource.hard, grokModel);
  const grokFastEffort = pickEnum(grokEffortSource.fast, GROK_EFFORTS, defaults.grok.effort.fast);
  const grokHardEffort = pickEnum(grokEffortSource.hard, GROK_EFFORTS, defaults.grok.effort.hard);
  if ("fast" in grokEffortSource && grokFastEffort !== grokEffortSource.fast) {
    warnings.push(`grok.effort.fast "${grokEffortSource.fast}" is not supported. Using ${grokFastEffort}.`);
  }
  if ("hard" in grokEffortSource && grokHardEffort !== grokEffortSource.hard) {
    warnings.push(`grok.effort.hard "${grokEffortSource.hard}" is not supported. Using ${grokHardEffort}.`);
  }

  const settings = {
    notes: Array.isArray(source.notes) ? source.notes.map(String) : clone(defaults.notes),
    qaProvider,
    claudeModel,
    grok: {
      model: grokModel,
      fast: grokFast,
      hard: grokHard,
      effort: { fast: grokFastEffort, hard: grokHardEffort },
    },
    model: pickString(source.model, hardModel),
    models: {
      fast: fastModel,
      hard: hardModel,
      thinking: { fast: fastThinking, hard: hardThinking },
      effort: { fast: fastEffort, hard: hardEffort },
      maxTokens: { fast: fastTokens, hard: hardTokens },
      maxTokensSearch: { fast: fastSearchTokens, hard: hardSearchTokens },
      prices,
    },
    startWithWindows: pickBool(source.startWithWindows, defaults.startWithWindows),
    voiceSpeed: pickVoiceSpeed(source.voiceSpeed, defaults.voiceSpeed, warnings),
    logLevel: pickLogLevel(source.logLevel, defaults.logLevel, warnings),
    hiddenMonitorIds: pickHiddenMonitorIds(source.hiddenMonitorIds),
    audioInputDeviceId: pickDeviceField(source.audioInputDeviceId),
    audioInputDeviceLabel: pickDeviceField(source.audioInputDeviceId) ? pickDeviceField(source.audioInputDeviceLabel) : "",
    audioOutputDeviceId: pickDeviceField(source.audioOutputDeviceId),
    audioOutputDeviceLabel: pickDeviceField(source.audioOutputDeviceId) ? pickDeviceField(source.audioOutputDeviceLabel) : "",
    apiVersion: pickString(source.apiVersion, defaults.apiVersion),
    maxTokens: pickInt(source.maxTokens, defaults.maxTokens, 256, 4096),
    effort,
    thinking,
    characterMonitor: pickInt(source.characterMonitor, defaults.characterMonitor, 1, 12),
    windowPosition: isPosition(source.windowPosition)
      ? { x: Math.round(source.windowPosition.x), y: Math.round(source.windowPosition.y) }
      : null,
    vadSilenceMs: pickInt(source.vadSilenceMs, defaults.vadSilenceMs, 400, 4000),
    vadThreshold: pickNumber(source.vadThreshold, defaults.vadThreshold, 0.005, 0.2),
    vadMaxUtteranceMs: pickInt(source.vadMaxUtteranceMs, defaults.vadMaxUtteranceMs, 3000, 120000),
    capture: {
      maxLongEdge: pickInt(captureSource.maxLongEdge, defaults.capture.maxLongEdge, 640, 3840),
      jpegQuality: pickInt(captureSource.jpegQuality, defaults.capture.jpegQuality, 40, 95),
    },
    recorder: {
      intervalMs: pickInt(recorderSource.intervalMs, defaults.recorder.intervalMs, 2000, 30000),
      audioChunkMs: pickInt(recorderSource.audioChunkMs, defaults.recorder.audioChunkMs, 10000, 120000),
      maxLongEdge: pickInt(recorderSource.maxLongEdge, defaults.recorder.maxLongEdge, 640, 2560),
      jpegQuality: pickInt(recorderSource.jpegQuality, defaults.recorder.jpegQuality, 30, 90),
      activeMinutes: pickInt(recorderSource.activeMinutes, defaults.recorder.activeMinutes, 1, 180),
      recycleMinutes: pickInt(recorderSource.recycleMinutes, defaults.recorder.recycleMinutes, 1, 24 * 60),
      skipMonitors: pickMonitorNumbers(
        recorderSource.skipMonitors,
        defaults.recorder.skipMonitors,
        "skipMonitors" in recorderSource,
        warnings,
      ),
      screenshots: pickBool(recorderSource.screenshots, defaults.recorder.screenshots),
    },
    retention: {
      maxAgeHours: pickInt(retentionSource.maxAgeHours, defaults.retention.maxAgeHours, 1, 24 * 30),
    },
    stt: {
      engine: sttEngine,
      model: pickString(sttSource.model, defaults.stt.model),
      device: sttDevicePick.device,
      language: "en",
      whisperCppExe: typeof sttSource.whisperCppExe === "string" ? sttSource.whisperCppExe.trim() : "",
      whisperCppModel: typeof sttSource.whisperCppModel === "string" ? sttSource.whisperCppModel.trim() : "",
    },
    tts: {
      engine: ttsEngine,
      voice: ttsVoice,
      speed: ttsSpeed,
      rate: pickInt(ttsSource.rate, defaults.tts.rate, -10, 10),
      provider: ttsProvider,
      xai: {
        voiceId: xaiVoice,
        language: "en",
        speed: xaiSpeed,
        sampleRate: defaults.tts.xai.sampleRate,
        bitRate: defaults.tts.xai.bitRate,
        optimizeStreamingLatency: defaults.tts.xai.optimizeStreamingLatency,
      },
      elevenlabs: {
        model: elevenModel,
        voiceId: elevenVoice,
        voicePresets: elevenPresets,
        speed: elevenSpeed,
        playbackRate,
        firstByteMs,
      },
    },
    webSearch: {
      maxUses: pickInt(searchSource.maxUses, defaults.webSearch.maxUses, 1, 8),
    },
    graphics: {
      disableHardwareAcceleration: pickBool(
        graphicsSource.disableHardwareAcceleration,
        defaults.graphics.disableHardwareAcceleration,
      ),
    },
    wakeListen: pickBool(source.wakeListen, defaults.wakeListen),
    wake: {
      gainTarget: pickNumber(wakeSource.gainTarget, defaults.wake.gainTarget, 0.02, 0.3),
      vadThreshold: pickNumber(wakeSource.vadThreshold, defaults.wake.vadThreshold, 0.004, 0.08),
      preRollMs: pickInt(wakeSource.preRollMs, defaults.wake.preRollMs, 200, 800),
      overlapMs: pickInt(wakeSource.overlapMs, defaults.wake.overlapMs, 200, 3000),
      logTranscripts: pickBool(wakeSource.logTranscripts, defaults.wake.logTranscripts),
      engine: pickEnum(wakeSource.engine, ["oww", "whisper", "both"], defaults.wake.engine),
      owwThreshold: pickNumber(wakeSource.owwThreshold, defaults.wake.owwThreshold, 0.05, 0.99),
      owwPatience: pickInt(wakeSource.owwPatience, defaults.wake.owwPatience, 1, 8),
      owwCooldownMs: pickInt(wakeSource.owwCooldownMs, defaults.wake.owwCooldownMs, 200, 10000),
    },
    voice: spokenVoice,
    qwenFirstAudioMs,
    qwenModel,
    qwenSpeaker,
    voiceDismiss: {
      enabled: pickBool(dismissSource.enabled, defaults.voiceDismiss.enabled),
      keywords: pickWordList(
        dismissSource.keywords,
        defaults.voiceDismiss.keywords,
        "keywords" in dismissSource,
      ),
      engine: pickEnum(dismissSource.engine, ["oww", "whisper", "both"], defaults.voiceDismiss.engine),
      owwThreshold: pickNumber(dismissSource.owwThreshold, defaults.voiceDismiss.owwThreshold, 0.05, 0.99),
      owwPatience: pickInt(dismissSource.owwPatience, defaults.voiceDismiss.owwPatience, 1, 8),
      owwCooldownMs: pickInt(dismissSource.owwCooldownMs, defaults.voiceDismiss.owwCooldownMs, 200, 10000),
    },
  };

  for (const [key, value] of Object.entries(source)) {
    if (key === "games" || key === "historyTurns" || key === "xSearch") continue;
    if (LEGACY_WAKE_KEYS.has(key)) continue;
    if (!KNOWN_KEYS.has(key)) settings[key] = value;
  }

  return { settings, warnings };
}

/**
 * Apply the fields from the settings window. Returns errors instead of
 * writing when something is blank or out of range. The caller merges and
 * writes the file.
 */
export function validateFormPatch(patch) {
  const errors = [];
  const model = typeof patch.model === "string" ? patch.model.trim() : "";
  if (Object.prototype.hasOwnProperty.call(patch, "model") && !model) errors.push("Model name is empty.");
  const modelsFast = patch.modelsFast == null ? "" : String(patch.modelsFast).trim();
  const modelsHard = patch.modelsHard == null ? "" : String(patch.modelsHard).trim();
  if (patch.modelsFast != null && !modelsFast) errors.push("Fast model is empty.");
  if (patch.modelsHard != null && !modelsHard) errors.push("Hard model is empty.");

  const monitor = Number(patch.characterMonitor);
  if (!Number.isInteger(monitor) || monitor < 1 || monitor > 12) {
    errors.push("Monitor number should be a whole number from 1 to 12.");
  }

  const silence = Number(patch.vadSilenceMs);
  if (!Number.isInteger(silence) || silence < 400 || silence > 4000) {
    errors.push("Silence before Flip stops listening should be between 400 and 4000 milliseconds.");
  }

  const edge = Number(patch.maxLongEdge);
  if (!Number.isInteger(edge) || edge < 640 || edge > 3840) {
    errors.push("Screenshot long edge should be between 640 and 3840.");
  }

  if (!EFFORTS.includes(patch.effort)) errors.push("Pick a thinking effort: low, medium, high, xhigh, or max.");
  if (!STT_ENGINES.includes(patch.sttEngine)) errors.push('Speech engine must be "transformers" or "whisper.cpp".');
  const sttDevice = typeof patch.sttDevice === "string" ? patch.sttDevice.trim() : "";
  if (sttDevice && !STT_DEVICES.includes(sttDevice)) {
    errors.push('Speech device must be "auto", "gpu", or "cpu".');
  }

  const rate = Number(patch.ttsRate);
  if (!Number.isInteger(rate) || rate < -10 || rate > 10) {
    errors.push("Voice rate should be a whole number from -10 to 10.");
  }

  const ttsEngine = typeof patch.ttsEngine === "string" ? patch.ttsEngine : "";
  if (ttsEngine && !TTS_ENGINES.includes(ttsEngine)) {
    errors.push('Voice engine must be "kokoro" or "windows-sapi".');
  }
  const qwenModel = typeof patch.qwenModel === "string" ? patch.qwenModel.trim() : "";
  if (qwenModel && !QWEN_MODELS.includes(qwenModel)) {
    errors.push('Qwen model must be "0.6B" or "1.7B".');
  }
  const qwenSpeaker = qwenSpeakerName(patch.qwenSpeaker);
  if (typeof patch.qwenSpeaker === "string" && patch.qwenSpeaker.trim() && !qwenSpeaker) {
    errors.push('Qwen speaker must be "Aiden", "Ryan", or "Serena".');
  }
  const ttsVoice = String(patch.ttsVoice || "").trim();
  if (ttsEngine === "kokoro" && ttsVoice && !KOKORO_VOICES.includes(ttsVoice)) {
    errors.push("Pick a Kokoro voice: af_heart, af_bella, af_nicole, or af_sky.");
  }
  const qaProvider = typeof patch.qaProvider === "string" ? patch.qaProvider.trim().toLowerCase() : "";
  if (qaProvider && !QA_PROVIDERS.includes(qaProvider)) {
    errors.push('API Selection must be "none", "grok", or "claude".');
  }
  const claudeModel = typeof patch.claudeModel === "string" ? patch.claudeModel.trim() : "";
  if (claudeModel && !CLAUDE_MODELS.includes(claudeModel)) {
    errors.push("Pick a Claude model Flip supports.");
  }
  const grokModel = typeof patch.grokModel === "string" ? patch.grokModel.trim() : "";
  if (grokModel && !GROK_MODELS.includes(grokModel)) {
    errors.push("Pick a Grok model from the list.");
  }
  const hasSpeed = patch.ttsSpeed != null && patch.ttsSpeed !== "";
  const ttsSpeed = hasSpeed ? Number(patch.ttsSpeed) : null;
  if (hasSpeed && (!Number.isFinite(ttsSpeed) || ttsSpeed < 0.5 || ttsSpeed > 2)) {
    errors.push("Voice speed should be between 0.5 and 2.");
  }

  if (errors.length) return { ok: false, errors, patch: null };
  return {
    ok: true,
    errors: [],
    patch: {
      ...(modelsHard || model ? { model: modelsHard || model } : {}),
      ...(modelsFast || modelsHard || patch.effort
        ? {
            models: {
              ...(modelsFast ? { fast: modelsFast } : {}),
              ...(modelsHard ? { hard: modelsHard } : {}),
              ...(patch.effort ? { effort: { hard: patch.effort } } : {}),
            },
          }
        : {}),
      characterMonitor: monitor,
      vadSilenceMs: silence,
      effort: patch.effort,
      capture: { maxLongEdge: edge },
      stt: {
        engine: patch.sttEngine,
        model: String(patch.sttModel || "").trim(),
        device: STT_DEVICES.includes(sttDevice) ? sttDevice : "auto",
        whisperCppExe: String(patch.whisperCppExe || "").trim(),
        whisperCppModel: String(patch.whisperCppModel || "").trim(),
      },
      ...(qwenModel ? { qwenModel } : {}),
      ...(qwenSpeaker ? { qwenSpeaker } : {}),
      ...(qaProvider ? { qaProvider } : {}),
      ...(claudeModel ? { claudeModel } : {}),
      ...(grokModel ? { grok: { model: grokModel, fast: grokModel, hard: grokModel } } : {}),
      tts: {
        ...(ttsEngine ? { engine: ttsEngine } : {}),
        voice: ttsVoice,
        rate,
        ...(hasSpeed ? { speed: ttsSpeed } : {}),
      },
      // Saving a monitor from the form moves Flip there, so forget the old drag point.
      windowPosition: null,
    },
  };
}
