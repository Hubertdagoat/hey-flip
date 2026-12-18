/**
 * While an answer is being spoken, a short mic clip can dismiss it.
 * The whole utterance must be the keyword, not a sentence that contains it.
 */

export const DISMISS_SILENCE_MS = 250;
export const DISMISS_MAX_MS = 1500;
/** Audio kept from before the VAD hears the word, so the first consonant is not cut. */
export const DISMISS_PREROLL_MS = 350;
/** Fuzzy mishearings apply only to a short clip while an answer is playing. */
export const DISMISS_FUZZY_MAX_MS = 1500;

export const DEFAULT_DISMISS_KEYWORDS = ["done", "stop"];
export const DISMISS_ENGINES = ["oww", "whisper", "both"];
/** Stricter than wake: two frames, because these are single words during speech. */
export const DEFAULT_DISMISS_OWW_THRESHOLD = 0.9;
export const DEFAULT_DISMISS_OWW_PATIENCE = 2;
export const DEFAULT_DISMISS_OWW_COOLDOWN_MS = 1500;

const TRAILING_FILLER = new Set(["you", "thank", "thanks", "uh", "um"]);
const STOP_HEARD = new Set(["stop", "stopped", "stops", "top", "tip", "stuff", "step", "stahp"]);
const DONE_HEARD = new Set(["done", "dun", "don", "tonk", "dunn", "dunk"]);

export function normalizeDismissText(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[^a-z\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function stripTrailingFiller(words) {
  const next = [...words];
  while (next.length) {
    const last = next[next.length - 1];
    if (next.length >= 2 && next[next.length - 2] === "thank" && last === "you") {
      next.splice(next.length - 2, 2);
      continue;
    }
    if (TRAILING_FILLER.has(last)) {
      next.pop();
      continue;
    }
    break;
  }
  return next;
}

function heardKeyword(word, allowed, fuzzy) {
  if (allowed.has(word)) return word;
  if (!fuzzy) return null;
  if (allowed.has("stop") && STOP_HEARD.has(word)) return "stop";
  if (allowed.has("done") && DONE_HEARD.has(word)) return "done";
  return null;
}

/**
 * The keyword when every remaining word is that same keyword.
 * Trailing Whisper fillers ("you", "thank you") are dropped.
 * Fuzzy aliases (tip, tonk) apply only when `fuzzy` is set.
 * A sentence returns null.
 */
export function voiceDismissMatch(text, keywords = DEFAULT_DISMISS_KEYWORDS, { fuzzy = false } = {}) {
  const words = stripTrailingFiller(normalizeDismissText(text).split(" ").filter(Boolean));
  if (!words.length) return null;
  const allowed = new Set((keywords || []).map((word) => normalizeDismissText(word)).filter(Boolean));
  const mapped = words.map((word) => heardKeyword(word, allowed, fuzzy));
  if (mapped.some((word) => !word)) return null;
  const keyword = mapped[0];
  if (!mapped.every((word) => word === keyword)) return null;
  return keyword;
}

/** Answering only. Listening, thinking, and idle do not listen for dismiss. */
export function voiceDismissActive({ enabled = true, paused = false, phase = "idle" } = {}) {
  return enabled !== false && !paused && phase === "talking";
}

export function voiceDismissLog(keyword) {
  return `Voice dismiss: heard "${keyword}".`;
}

export function voiceDismissOwwLog(keyword, score) {
  const shown = Number(score);
  const text = Number.isFinite(shown) ? shown.toFixed(2) : "0.00";
  return `Voice dismiss: openWakeWord heard "${keyword}" (score ${text}).`;
}

/** `both` keeps the model and the Whisper clip. The first hit dismisses. */
export function dismissListeners(engine) {
  const choice = DISMISS_ENGINES.includes(engine) ? engine : "both";
  return {
    oww: choice !== "whisper",
    whisper: choice !== "oww",
  };
}

/**
 * openWakeWord stop/done only while an answer is playing, and only when
 * the dismiss engine includes the model.
 */
export function dismissOwwActive({ enabled = true, paused = false, phase = "idle", engine = "both" } = {}) {
  return voiceDismissActive({ enabled, paused, phase }) && dismissListeners(engine).oww;
}

/**
 * Speech, not a click or a faint bleed. RMS is in the -1..1 mic range.
 * A key click is short and much peakier than a spoken word.
 */
export function dismissEnergyOk({ rms = 0, peak = 0, voicedMs = 0 } = {}) {
  const level = Number(rms) || 0;
  const top = Number(peak) || 0;
  const voiced = Number(voicedMs) || 0;
  if (level < 0.015) return false;
  if (voiced < 140) return false;
  if (level > 0 && top / level > 10) return false;
  return true;
}

/**
 * True when the mic is no louder than playback delayed by a room or a
 * headphone cup. TTS rms and mic rms are both in the -1..1 range.
 */
export function echoCoversHit({ micRms = 0, ttsRms = 0 } = {}) {
  const echo = Number(ttsRms) || 0;
  const mic = Number(micRms) || 0;
  if (echo < 0.02) return false;
  // A fifth of the playback is already a loud leak. A spoken word sits above it.
  return mic < echo * 0.2;
}

/** Level of one buffer, for the dismiss energy gate. */
export function clipLevels(samples, sampleRate = 16000) {
  const list = samples || [];
  const rate = Math.max(1, Number(sampleRate) || 16000);
  const frame = Math.max(1, Math.round(rate * 0.02));
  let sum = 0;
  let peak = 0;
  let voiced = 0;
  for (let index = 0; index < list.length; index += 1) {
    const value = list[index];
    const abs = Math.abs(value);
    if (abs > peak) peak = abs;
    sum += value * value;
  }
  for (let index = 0; index + frame <= list.length; index += frame) {
    let frameSum = 0;
    for (let offset = 0; offset < frame; offset += 1) {
      const value = list[index + offset];
      frameSum += value * value;
    }
    if (Math.sqrt(frameSum / frame) >= 0.012) voiced += (frame / rate) * 1000;
  }
  return {
    rms: list.length ? Math.sqrt(sum / list.length) : 0,
    peak,
    voicedMs: voiced,
  };
}

/**
 * While speech is playing, an openWakeWord hit is only a candidate.
 * Whisper must hear stop or done as the whole utterance, with no fuzzy aliases.
 */
export function owwDismissVerdict({
  keyword = "",
  score = 0,
  rms = 0,
  peak = 0,
  voicedMs = 0,
  whisperText = "",
  echo = false,
  keywords = DEFAULT_DISMISS_KEYWORDS,
} = {}) {
  const heard = String(whisperText || "").replace(/\s+/g, " ").trim();
  const energy = dismissEnergyOk({ rms, peak, voicedMs });
  const strict = voiceDismissMatch(whisperText, keywords, { fuzzy: false });
  const confirmed = Boolean(energy && !echo && strict);
  const shown = Number(score);
  const scoreText = Number.isFinite(shown) ? shown.toFixed(2) : "0.00";
  const status = confirmed ? "confirmed" : "rejected";
  return {
    action: confirmed ? "dismiss" : "reject",
    keyword: confirmed ? strict : null,
    log: `Voice dismiss: oww ${keyword} ${scoreText} rms ${(Number(rms) || 0).toFixed(3)} vad ${Math.round(Number(voicedMs) || 0)}ms ${status}, whisper heard "${heard}".`,
  };
}

/** Recent TTS playback levels, in the -1..1 range, keyed by clock time. */
export function createPlaybackEnvelope(maxMs = 2000) {
  const bins = [];
  return {
    push(samples, sampleRate = 24000, now = Date.now()) {
      const rate = Math.max(1, Number(sampleRate) || 24000);
      const hop = Math.max(1, Math.round(rate * 0.02));
      const start = now + 30;
      const list = samples || [];
      for (let index = 0; index < list.length; index += hop) {
        const count = Math.min(hop, list.length - index);
        let sum = 0;
        for (let offset = 0; offset < count; offset += 1) {
          const value = list[index + offset];
          sum += value * value;
        }
        bins.push({ t: start + (index / rate) * 1000, rms: Math.sqrt(sum / count) });
      }
      const cutoff = now - maxMs;
      while (bins.length && bins[0].t < cutoff) bins.shift();
    },
    clear() {
      bins.length = 0;
    },
    /** Loudest TTS level at a speaker delay of 50–300 ms. */
    delayedRms(now = Date.now()) {
      let loudest = 0;
      for (const lag of [50, 100, 150, 200, 250, 300]) {
        const target = now - lag;
        let best = 0;
        let bestDt = 80;
        for (const bin of bins) {
          const dt = Math.abs(bin.t - target);
          if (dt < bestDt) {
            bestDt = dt;
            best = bin.rms;
          }
        }
        if (best > loudest) loudest = best;
      }
      return loudest;
    },
  };
}

/** Whichever listener hits first. A model score is earlier than a finished clip. */
export function firstDismiss(owwHit, whisperHit) {
  if (owwHit?.action === "dismiss") return owwHit;
  if (whisperHit?.action === "dismiss") return whisperHit;
  return { action: "ignore", saveAsk: false };
}

export function voiceDismissClipLog(clipMs, text, matched) {
  const seconds = Math.max(0, Number(clipMs) || 0) / 1000;
  const heard = String(text || "").replace(/\s+/g, " ").trim();
  return `Voice dismiss: clip ${seconds.toFixed(1)}s heard "${heard}" -> ${matched ? "match" : "no match"}`;
}

/**
 * A matching clip while answering cuts speech and closes the bubble.
 * It is not an ask, so it is not written to the Saved folder.
 */
export function voiceDismissAction(text, { active = false, keywords = DEFAULT_DISMISS_KEYWORDS, clipMs = 0 } = {}) {
  if (!active) return { action: "ignore", saveAsk: false };
  const fuzzy = clipMs > 0 && clipMs < DISMISS_FUZZY_MAX_MS;
  const keyword = voiceDismissMatch(text, keywords, { fuzzy });
  if (!keyword) return { action: "ignore", saveAsk: false };
  return {
    action: "dismiss",
    keyword,
    stopSpeech: true,
    closeBubble: true,
    saveAsk: false,
    log: voiceDismissLog(keyword),
  };
}
