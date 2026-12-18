/**
 * Follow the spoken word in the answer bubble.
 * Timing is estimated from when each sentence's audio is scheduled.
 * The audio samples themselves are not changed.
 */

export const DEFAULT_CHARS_PER_SEC = 15;

export function normalizeWord(word) {
  return String(word || "").toLowerCase().replace(/[^a-z0-9']/g, "");
}

export function wordWeight(word) {
  const letters = normalizeWord(word).length || 1;
  const pause = /[.!?]$/.test(word) ? 2 : /[,;:]$/.test(word) ? 1 : 0;
  return letters + pause;
}

export function spokenWords(text) {
  return String(text || "").split(/\s+/).filter(Boolean).map((raw) => ({
    raw,
    key: normalizeWord(raw),
    weight: wordWeight(raw),
  }));
}

export function displayWords(text) {
  const source = String(text || "");
  const words = [];
  const pattern = /\S+/g;
  let match = pattern.exec(source);
  let index = 0;
  while (match) {
    words.push({
      index,
      text: match[0],
      key: normalizeWord(match[0]),
    });
    index += 1;
    match = pattern.exec(source);
  }
  return words;
}

/** Spoken word i maps to a display word index, or -1 when the bubble has no match. */
export function mapSpokenToDisplay(spoken, display) {
  const map = new Array(spoken.length).fill(-1);
  let cursor = 0;
  for (let i = 0; i < spoken.length; i += 1) {
    const key = spoken[i].key;
    if (!key) continue;
    while (cursor < display.length && display[cursor].key !== key) cursor += 1;
    if (cursor >= display.length) break;
    map[i] = display[cursor].index;
    cursor += 1;
  }
  return map;
}

export function sentenceWordTimes({ start, end, words }) {
  const total = words.reduce((sum, word) => sum + word.weight, 0) || 1;
  const span = Math.max(0, Number(end) - Number(start));
  let cursor = Number(start) || 0;
  return words.map((word) => {
    const duration = span * (word.weight / total);
    const slot = { ...word, start: cursor, end: cursor + duration };
    cursor += duration;
    return slot;
  });
}

export function emptyFollow() {
  return { sentences: [] };
}

export function noteScheduled(state, { sentenceIndex, sentence, start, end } = {}) {
  const index = Number(sentenceIndex);
  if (!Number.isFinite(index)) return state || emptyFollow();
  const sentences = (state?.sentences || []).map((item) => ({ ...item }));
  let slot = sentences.find((item) => item.index === index);
  if (!slot) {
    slot = {
      index,
      text: String(sentence || ""),
      start: Number(start) || 0,
      end: Number(end) || Number(start) || 0,
      complete: false,
    };
    sentences.push(slot);
    sentences.sort((left, right) => left.index - right.index);
  } else {
    if (sentence) slot.text = String(sentence);
    if (Number.isFinite(Number(start))) slot.start = Math.min(slot.start, Number(start));
    if (Number.isFinite(Number(end))) slot.end = Math.max(slot.end, Number(end));
  }
  for (const item of sentences) {
    if (item.index < index) item.complete = true;
  }
  return { sentences };
}

export function noteSpeechEnded(state) {
  return {
    sentences: (state?.sentences || []).map((item) => ({ ...item, complete: true })),
  };
}

function charsOf(text) {
  return spokenWords(text).reduce((sum, word) => sum + word.weight, 0);
}

export function charsPerSec(sentences, fallback = DEFAULT_CHARS_PER_SEC) {
  const rates = [];
  for (const sentence of sentences || []) {
    if (!sentence.complete || !(sentence.end > sentence.start)) continue;
    const chars = charsOf(sentence.text);
    if (chars > 0) rates.push(chars / (sentence.end - sentence.start));
  }
  if (!rates.length) return fallback;
  return rates.reduce((sum, rate) => sum + rate, 0) / rates.length;
}

export function buildTimeline(state, { charsPerSecond = DEFAULT_CHARS_PER_SEC } = {}) {
  const sentences = state?.sentences || [];
  const rate = charsPerSec(sentences, charsPerSecond);
  const words = [];
  let spokenIndex = 0;
  for (const sentence of sentences) {
    const pieces = spokenWords(sentence.text);
    let end = sentence.end;
    if (!sentence.complete || !(end > sentence.start)) {
      end = sentence.start + (charsOf(sentence.text) / rate);
    }
    const timed = sentenceWordTimes({ start: sentence.start, end, words: pieces });
    for (const word of timed) {
      words.push({ ...word, sentenceIndex: sentence.index, spokenIndex });
      spokenIndex += 1;
    }
  }
  return { words, rate };
}

export function wordIndexAt(words, time) {
  if (!words?.length || !Number.isFinite(time)) return -1;
  if (time < words[0].start) return -1;
  let index = -1;
  for (let i = 0; i < words.length; i += 1) {
    if (time + 1e-9 >= words[i].start) index = i;
    else break;
  }
  return index;
}

export function displayIndexAt(state, displayText, time, options) {
  const timeline = buildTimeline(state, options);
  const spokenIndex = wordIndexAt(timeline.words, time);
  if (spokenIndex < 0) return -1;
  const map = mapSpokenToDisplay(timeline.words, displayWords(displayText));
  return map[spokenIndex] ?? -1;
}

export function isNewLine(previousTop, nextTop, tolerance = 2) {
  if (!Number.isFinite(nextTop)) return false;
  if (!Number.isFinite(previousTop)) return true;
  return Math.abs(nextTop - previousTop) > tolerance;
}

/**
 * On a new line, scroll down so the line above stays in view when it fits.
 * Never scroll upward, and never past the bottom of the bubble.
 */
export function scrollTarget({
  lineTop,
  lineHeight,
  scrollTop,
  clientHeight,
  scrollHeight,
} = {}) {
  const top = Number(lineTop) || 0;
  const height = Math.max(1, Number(lineHeight) || 1);
  const current = Math.max(0, Number(scrollTop) || 0);
  const view = Math.max(0, Number(clientHeight) || 0);
  const full = Math.max(0, Number(scrollHeight) || 0);
  const maxScroll = Math.max(0, full - view);
  const desired = Math.min(maxScroll, Math.max(0, top - height));
  if (desired > current) return desired;
  return current;
}

/** Keep painting while audio for this answer is scheduled and has not drained. */
export function followShouldTick({ drained = false, sentenceCount = 0 } = {}) {
  return !drained && Number(sentenceCount) > 0;
}

/**
 * Scroll events never count as a user. A smooth scroll keeps firing after
 * it reaches the target, and that trailing event must not pause auto-scroll.
 * Arrival only clears the programmed target.
 */
export function scrollGesture({
  scrollTop = 0,
  programmedTop = null,
  programmatic = false,
  tolerance = 2,
} = {}) {
  if (programmatic || programmedTop == null) return { manual: false, arrived: false };
  const arrived = Math.abs(Number(scrollTop) - Number(programmedTop)) <= tolerance;
  return { manual: false, arrived };
}

const SCROLL_KEYS = new Set([
  "ArrowUp",
  "ArrowDown",
  "PageUp",
  "PageDown",
  "Home",
  "End",
  " ",
]);

/** Wheel, scrollbar gutter, keyboard, and touch are the only pauses. */
export function userScrollIntent({ type, offsetX, clientWidth, key } = {}) {
  if (type === "wheel" || type === "touchstart" || type === "touchmove") return true;
  if (type === "pointerdown") return Number(offsetX) >= Number(clientWidth);
  if (type === "keydown") return SCROLL_KEYS.has(key);
  return false;
}

export function followScroll({
  previousTop,
  nextTop,
  lineHeight,
  scrollTop,
  clientHeight,
  scrollHeight,
  userPaused = false,
} = {}) {
  if (userPaused || !isNewLine(previousTop, nextTop)) {
    return { scroll: false, top: Math.max(0, Number(scrollTop) || 0) };
  }
  const top = scrollTarget({
    lineTop: nextTop,
    lineHeight,
    scrollTop,
    clientHeight,
    scrollHeight,
  });
  return { scroll: top !== scrollTop, top };
}
