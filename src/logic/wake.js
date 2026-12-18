/**
 * Spot "Hey Flip" in a local transcript.
 *
 * The recorder already has a silence detector. A short clip is heard by
 * the Whisper model Flip has loaded. The phrase can sit anywhere in that
 * clip, because people keep talking through the gap that would have ended
 * it. This file only decides whether that text contained the wake phrase,
 * which mode was named, and whether the words after it are the question.
 * Nothing here talks to the network or keeps a transcript.
 */

export const WAKE_SILENCE_MS = 600;
export const WAKE_MAX_MS = 15000;
/** After a phrase-only wake, how long to wait for the question to start. */
export const WAKE_LISTEN_FOR_SPEECH_MS = 5000;
/** A wake keeps the mic open this long for a real question, not a filler word. */
export const WAKE_QUESTION_WAIT_MS = 6000;
/** Silence that ends a normal question. The longer wait is only for filler. */
export const QUESTION_END_SILENCE_MS = 1750;
/** Show thinking while the clip is still closing, once speech has been this quiet. */
export const THINKING_PLACEHOLDER_MS = 3000;
/** Fewer content words than this is not sent to Claude. */
export const WAKE_MIN_REAL_WORDS = 2;
export const WAKE_FILLER_WORDS = new Set(["like", "um", "uh", "uhh", "umm", "so", "okay", "ok", "you", "hmm", "ah", "er"]);
/** Audio from the end of one clip prepended to the next, so a cut word is heard twice. */
export const WAKE_OVERLAP_MS = 1000;
export const WAKE_PREROLL_MS = 400;
/** How many wake clips may wait while one transcription is in flight. */
export const WAKE_QUEUE_MAX = 3;
/** Transcribe a wake clip this far into the speech, before it ends. */
export const WAKE_PEEK_MS = 1200;
/**
 * A whisper spotting clip must not grow into a long transcription.
 * Once the phrase is confirmed, the question recorder takes over.
 */
export const WHISPER_WAKE_MAX_MS = 5000;
export const WAKE_MIN_SPEECH_MS = 150;

const EXACT_LEADS = ["okay", "they", "hey", "hay", "the", "hi", "eh", "ay", "a"];
const FUZZY_LEADS = ["hey", "hay", "hi", "they", "a", "eh", "ay"];
const EXACT_NAMES = ["flipped", "flips", "flipp", "flick", "flit", "slip", "clip", "phil", "phillip", "philip", "filip", "flip"];
const RESTRICTED_LEADS = new Set(["a", "they", "the"]);
const QUESTION_START = /^(what|why|how|who|when|where|which|is|are|can|could|do|does|did|will|would|should|please|tell|show|check|look)\b/;

function normalize(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[.!?]+/g, " . ")
    .replace(/[^a-z0-9'.\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function questionLike(rest) {
  return QUESTION_START.test(rest);
}

function editDistance(left, right) {
  const a = String(left);
  const b = String(right);
  const rows = a.length + 1;
  const cols = b.length + 1;
  const grid = Array.from({ length: rows }, () => new Array(cols).fill(0));
  for (let row = 0; row < rows; row += 1) grid[row][0] = row;
  for (let col = 0; col < cols; col += 1) grid[0][col] = col;
  for (let row = 1; row < rows; row += 1) {
    for (let col = 1; col < cols; col += 1) {
      const cost = a[row - 1] === b[col - 1] ? 0 : 1;
      grid[row][col] = Math.min(
        grid[row - 1][col] + 1,
        grid[row][col - 1] + 1,
        grid[row - 1][col - 1] + cost,
      );
    }
  }
  return grid[a.length][b.length];
}

function nearest(word, choices, maxDistance) {
  let best = "";
  let bestDistance = maxDistance + 1;
  for (const choice of choices) {
    if (Math.abs(choice.length - word.length) > maxDistance) continue;
    const distance = editDistance(word, choice);
    if (distance < bestDistance) {
      best = choice;
      bestDistance = distance;
    }
  }
  return bestDistance <= maxDistance ? { word: best, distance: bestDistance } : null;
}

function matchLead(word) {
  if (EXACT_LEADS.includes(word)) return { lead: word, distance: 0 };
  const fuzzy = nearest(word, FUZZY_LEADS, 1);
  if (!fuzzy || fuzzy.distance === 0) return null;
  return { lead: fuzzy.word, distance: fuzzy.distance };
}

const HARD_MODE_WORDS = new Set(["hard", "hart", "heart"]);

function takeMode(rest) {
  const match = String(rest || "").match(/^([a-z]+)\b/);
  if (!match) return { mode: "fast", question: String(rest || "").trim(), modeSet: false };
  const word = match[1];
  if (word === "fast" || HARD_MODE_WORDS.has(word)) {
    return {
      mode: word === "fast" ? "fast" : "hard",
      question: rest.slice(match[0].length).trim(),
      modeSet: true,
    };
  }
  return { mode: "fast", question: String(rest || "").trim(), modeSet: false };
}

function contentWords(question) {
  return String(question || "")
    .toLowerCase()
    .replace(/[^a-z']+/g, " ")
    .split(/\s+/)
    .filter((word) => word && !WAKE_FILLER_WORDS.has(word));
}

function matchName(word) {
  if (EXACT_NAMES.includes(word)) return true;
  return Math.abs(word.length - 4) <= 1 && editDistance(word, "flip") <= 1;
}

const MODE_TAILS = [
  ["heart", "hard"],
  ["hart", "hard"],
  ["hard", "hard"],
  ["fast", "fast"],
];

/** "fliphard" / "fliphart" / "flipfast": the mode word glued to the name. */
function splitNameAndMode(word) {
  for (const [tail, mode] of MODE_TAILS) {
    if (!word.endsWith(tail) || word.length <= tail.length) continue;
    const name = word.slice(0, word.length - tail.length);
    if (matchName(name)) return { name, mode };
  }
  return null;
}

function splitJoined(word) {
  const leads = [...EXACT_LEADS].sort((left, right) => right.length - left.length);
  for (const lead of leads) {
    if (!word.startsWith(lead) || word.length <= lead.length) continue;
    const rest = word.slice(lead.length);
    if (matchName(rest)) return { lead, name: rest, distance: 0 };
    const glued = splitNameAndMode(rest);
    if (glued) return { lead, name: glued.name, mode: glued.mode, distance: 0 };
  }
  return null;
}

function atSentenceStart(tokens, index) {
  if (index <= 0) return true;
  return tokens[index - 1].word === ".";
}

/**
 * The last Hey Flip in the text wins. Words before it are ignored.
 * A bare "flip", with no lead word, is not a wake.
 * "they flip" and "the flip" are Whisper misses, not ordinary verbs:
 * "the flip" only counts at the start or after a sentence, and neither
 * counts when real words follow, such as "they flip burgers".
 * @returns {{ mode: "fast" | "hard", question: string } | null}
 */
export function parseWake(text) {
  const normalized = normalize(text);
  if (!normalized) return null;
  const tokens = normalized.split(" ").filter(Boolean).map((word) => ({ word }));
  const hits = [];
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token.word === ".") continue;
    const joined = splitJoined(token.word);
    if (joined && (index + 1 >= tokens.length || tokens[index + 1].word !== "flip")) {
      hits.push({
        index,
        next: index + 1,
        lead: joined.lead,
        distance: joined.distance,
        mode: joined.mode || "",
      });
      continue;
    }
    if (index + 1 >= tokens.length) continue;
    const name = tokens[index + 1].word;
    const glued = name === "." ? null : splitNameAndMode(name);
    if (glued) {
      const lead = matchLead(token.word);
      if (!lead) continue;
      hits.push({
        index,
        next: index + 2,
        lead: lead.lead,
        distance: lead.distance,
        mode: glued.mode,
      });
      continue;
    }
    if (name === "." || !matchName(name)) continue;
    const lead = matchLead(token.word);
    if (!lead) continue;
    hits.push({
      index,
      next: index + 2,
      lead: lead.lead,
      distance: lead.distance,
    });
  }
  for (let hit = hits.length - 1; hit >= 0; hit -= 1) {
    const found = hits[hit];
    let rest = tokens.slice(found.next).map((token) => token.word).filter((word) => word !== ".").join(" ");
    let mode = found.mode || "";
    if (!mode) {
      const picked = takeMode(rest);
      mode = picked.mode;
      rest = picked.question;
    }
    if (/^(um|uh|hmm|ok|okay)$/.test(rest)) rest = "";
    if (RESTRICTED_LEADS.has(found.lead) && rest && !questionLike(rest)) continue;
    if (found.lead === "the" && !atSentenceStart(tokens, found.index)) continue;
    if (found.distance > 1) continue;
    return { mode, question: rest };
  }
  return null;
}

/**
 * The openWakeWord follow clip starts after the wake phrase, so the mode
 * word can be the first word. "Hard. Can you tell me?" is Hard, and the
 * question is what follows. A clip with no mode word stays Fast.
 */
export function leadingWakeMode(text) {
  const normalized = normalize(text);
  const rest = normalized.split(" ").filter((word) => word && word !== ".").join(" ");
  const picked = takeMode(rest);
  return { mode: picked.mode, question: picked.question, modeSet: picked.modeSet };
}

/**
 * Drop a wake phrase from the start of a question clip. The openWakeWord
 * score lands after "hey flip", so the pre-roll transcript still begins
 * with that phrase. Mode words after it stay.
 */
export function stripLeadingWake(text) {
  const normalized = normalize(text);
  const tokens = normalized.split(" ").filter((word) => word && word !== ".");
  if (!tokens.length) return "";
  const joined = splitJoined(tokens[0]);
  if (joined && (tokens.length === 1 || !matchName(tokens[1]))) {
    return tokens.slice(1).join(" ");
  }
  if (tokens.length < 2) return tokens.join(" ");
  const lead = matchLead(tokens[0]);
  if (!lead || !matchName(tokens[1]) || lead.distance > 1) return tokens.join(" ");
  const rest = tokens.slice(2).join(" ");
  if (RESTRICTED_LEADS.has(lead.lead) && !/^(fast|hard|hart|heart)\b/.test(rest)) {
    return tokens.join(" ");
  }
  return rest;
}

/**
 * Empty, filler, or a single content word is not a question. Keep the mic
 * open until `waitMs` has passed since the trigger, then go idle quietly.
 * A leading wake phrase is removed before the mode word is read.
 */
export function wakeQuestionDecision(text, { elapsedMs = 0, waitMs = WAKE_QUESTION_WAIT_MS } = {}) {
  const stripped = stripLeadingWake(text);
  const phrase = parseWake(stripped);
  const led = leadingWakeMode(stripped);
  const heard = phrase || { mode: led.mode, question: led.question };
  const gluedFast = /\bflipfast\b/.test(normalize(text));
  const modeSet = Boolean(led.modeSet || phrase?.mode === "hard" || heard.mode === "hard" || gluedFast);
  const mode = (led.modeSet || !phrase) ? led.mode : heard.mode;
  const question = (led.modeSet || !phrase) ? led.question : heard.question;
  if (contentWords(question).length >= WAKE_MIN_REAL_WORDS) {
    return { action: "ask", mode, question, modeSet };
  }
  if (elapsedMs < waitMs) return { action: "keep", mode, question, modeSet };
  return { action: "idle", mode, question, modeSet };
}

/**
 * Whisper may show Listening only after a transcript contains Hey Flip
 * (including the fuzzy leads). Raw speech is not a wake. openWakeWord and
 * the follow-up button are already confirmed, so they show immediately.
 */
export function shouldShowListening({ source, transcript = "" } = {}) {
  if (source === "oww" || source === "follow-up") return true;
  if (source !== "whisper") return false;
  return Boolean(parseWake(transcript));
}

/** A partial whisper transcript either keeps spotting or hands the question recorder the clip. */
export function whisperPeekAction(transcript) {
  return shouldShowListening({ source: "whisper", transcript }) ? "handoff" : "continue";
}

/**
 * When a whisper clip closes, Listening must not stay up through transcription.
 * Thinking starts immediately if the wake phrase was already confirmed.
 */
export function whisperClosedClipUi({ wakeConfirmed = false } = {}) {
  return wakeConfirmed ? "thinking" : "hold";
}

/** Listening UI timing line. N is milliseconds after the wake score. */
export function listeningShownLine(elapsedMs, source = "oww") {
  const ms = Math.max(0, Math.round(Number(elapsedMs) || 0));
  return `Wake: listening shown ${ms} ms after trigger (source=${source})`;
}

/**
 * After real speech, a short quiet ends the clip. A longer quiet, while the
 * clip is still open, is only a thinking placeholder. No speech yet means
 * keep waiting (the filler window), and do not end on silence.
 */
export function questionSilenceAction({
  speechHeard = false,
  silenceMs = 0,
  placeholderShown = false,
  endMs = QUESTION_END_SILENCE_MS,
  placeholderMs = THINKING_PLACEHOLDER_MS,
} = {}) {
  if (!speechHeard) return "wait";
  if (silenceMs >= endMs) return "finalize";
  if (silenceMs >= placeholderMs && !placeholderShown) return "placeholder";
  return "listen";
}

/**
 * A score during the answer can barge in. Echo cancellation means the mic
 * is the person, not the speakers. Without it, only a high score counts.
 */
export function allowBargeIn({ score = 0, speaking = false, echoCancellation = false, floor = 0.95 } = {}) {
  if (!speaking) return true;
  if (echoCancellation) return true;
  return Number(score) >= floor;
}

/**
 * A wake may start a new listen from idle, or barge in only while speech
 * is actually playing. Transcribing, capturing, and waiting on Claude are
 * left alone.
 */
/** How long Whisper may take to check a wake. Listening stays open the whole time. */
export const WAKE_CONFIRM_MS = 1200;
/** About 1.5 s around the score, plus a little audio from before it. */
export const WAKE_CONFIRM_AUDIO_MS = 1900;

/**
 * A spoken "hey flip" is a few hundred milliseconds of voice, not a click
 * and not a long yawn. RMS is in the -1..1 mic range.
 */
export function wakeEnergyOk({ rms = 0, peak = 0, voicedMs = 0 } = {}) {
  const level = Number(rms) || 0;
  const top = Number(peak) || 0;
  const voiced = Number(voicedMs) || 0;
  if (level < 0.015) return false;
  if (voiced < 220 || voiced > 1200) return false;
  if (level > 0 && top / level > 10) return false;
  return true;
}

/**
 * An openWakeWord score only opens a candidate.
 * The energy gate rejects a yawn, a click, or silence.
 * A timeout, an empty transcript, or a Whisper error keeps the wake.
 * Whisper rejects only when it returns words that are not the phrase.
 */
export function owwWakeVerdict({
  score = 0,
  rms = 0,
  peak = 0,
  voicedMs = 0,
  samples = 0,
  sampleRate = 16000,
  whisperText = "",
  outcome = "text",
} = {}) {
  const heard = String(whisperText || "").replace(/\s+/g, " ").trim();
  const shown = Number(score);
  const scoreText = Number.isFinite(shown) ? shown.toFixed(2) : "0.00";
  const level = Number(rms) || 0;
  const clip = `${Math.max(0, Math.round(samples))} samples at ${Math.round(sampleRate) || 16000} Hz, rms ${level.toFixed(3)}`;
  if (!wakeEnergyOk({ rms, peak, voicedMs })) {
    return {
      action: "reject",
      reason: "energy",
      mode: null,
      log: `Wake: oww ${scoreText} rejected, ${clip}, energy.`,
    };
  }
  if (outcome === "timeout" || outcome === "empty" || outcome === "error") {
    return {
      action: "confirm",
      reason: outcome,
      mode: null,
      log: `Wake: oww ${scoreText} kept, ${clip}, ${outcome}.`,
    };
  }
  const phrase = parseWake(whisperText);
  if (phrase) {
    return {
      action: "confirm",
      reason: "match",
      mode: phrase.mode,
      log: `Wake: oww ${scoreText} confirmed, ${clip}, whisper heard "${heard}".`,
    };
  }
  return {
    action: "reject",
    reason: "mismatch",
    mode: null,
    log: `Wake: oww ${scoreText} rejected, ${clip}, mismatch, whisper heard "${heard}".`,
  };
}

export function owwFireAction({ listening = false, speaking = false, phase = "idle", whisperClip = false } = {}) {
  // The question recorder owns the mic. A whisper spotting clip does not:
  // openWakeWord takes that clip over, even if its UI already says Listening.
  if (listening) return "ignore";
  if (whisperClip || phase === "listening") return speaking ? "barge" : "wake";
  if (speaking) return "barge";
  if (phase === "thinking" || phase === "talking") return "ignore";
  return "wake";
}

/** Prefer a wake phrase in the clip. Otherwise take a leading mode word. */
export function owwUtterance(text) {
  const phrase = parseWake(text);
  if (phrase) return phrase;
  const led = leadingWakeMode(text);
  return { mode: led.mode, question: led.question };
}

/** A junk transcript is still usable when the wake phrase is already in it. */
export function keepWakeTranscript(text) {
  return Boolean(parseWake(text));
}

export function clipTranscript(text, limit = 120) {
  const cleaned = String(text || "").replace(/\s+/g, " ").trim();
  if (cleaned.length <= limit) return cleaned;
  return cleaned.slice(0, limit);
}

function wakeCarryText(text, words = 8) {
  const normalized = normalize(text);
  if (!normalized) return "";
  return normalized.split(" ").slice(-words).join(" ");
}

function stripPrefix(text, prefix) {
  if (!prefix) return text;
  if (text === prefix) return "";
  if (text.startsWith(`${prefix} `)) return text.slice(prefix.length).trim();
  return text;
}

/**
 * Join a phrase that was cut between clips, and don't hear the same wake
 * again when the next clip still starts with the words we already accepted.
 */
export function decideWake({ carry = "", woke = false, transcript = "" } = {}) {
  const current = normalize(transcript);
  const prefix = normalize(carry);
  const text = woke ? stripPrefix(current, prefix) : [prefix, current].filter(Boolean).join(" ");
  const heard = parseWake(text);
  if (!text) {
    return { heard: null, text, reason: "empty", carry: "", woke: false };
  }
  if (!heard) {
    return { heard: null, text, reason: "no wake phrase", carry: wakeCarryText(text), woke: false };
  }
  return { heard, text, reason: "", carry: "", woke: true };
}

/** One transcription at a time. A full queue drops the oldest clip. */
export function enqueueWakeClip(queue, clip, max = WAKE_QUEUE_MAX) {
  const next = [...(queue || []), clip];
  let dropped = 0;
  const limit = Math.max(1, Number(max) || WAKE_QUEUE_MAX);
  while (next.length > limit) {
    next.shift();
    dropped += 1;
  }
  return { queue: next, dropped };
}

/** The tail of a wake clip. The next clip starts with this audio. */
export function wakeOverlapChunks(chunks, sampleRate, keepMs = WAKE_OVERLAP_MS) {
  const rate = Number(sampleRate) || 0;
  const list = chunks || [];
  if (!list.length || rate <= 0 || keepMs <= 0) return [];
  const kept = [];
  let total = 0;
  for (let index = list.length - 1; index >= 0; index -= 1) {
    const chunk = list[index];
    kept.push(chunk);
    total += ((chunk?.length || 0) / rate) * 1000;
    if (total >= keepMs) break;
  }
  return kept.reverse();
}

/** Wake spotting runs only while Flip is idle and the tray switch is on. */
export function wakeArmed({ enabled = true, paused = false, listening = false, busy = false } = {}) {
  return enabled !== false && !paused && !listening && !busy;
}

/**
 * Spotting is off while listening, thinking, or the voice is actually
 * playing. An answer bubble that is still on screen does not count.
 */
export function wakeSpotting({
  enabled = true,
  paused = false,
  listening = false,
  thinking = false,
  speaking = false,
  recording = false,
} = {}) {
  return wakeArmed({
    enabled,
    paused,
    listening,
    busy: Boolean(thinking || speaking || recording),
  });
}
