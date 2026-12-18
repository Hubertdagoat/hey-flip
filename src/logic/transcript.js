/**
 * Tidy text that came back from Whisper before Flip acts on it.
 */

import zlib from "node:zlib";

/** A word repeated more times than this in a row is a stuck decoder. */
export const REPEAT_LIMIT = 5;
/** Whisper treats text that compresses tighter than this as a hallucination. */
export const COMPRESSION_LIMIT = 2.4;
/** Share of letters that are not Latin script before the transcript is rejected. */
export const NON_LATIN_LIMIT = 0.3;

const BLANK = /^(\[blank_audio\]|\[silence\]|\(silence\)|\(blank audio\)|\[music\]|\[noise\])$/i;
const SILENCE_HALLUCINATION = /^(thank you|thanks for watching|you)$/;

/** Whisper invents these when the mic is quiet. */
export function isSilenceHallucination(text) {
  const cleaned = String(text || "")
    .toLowerCase()
    .replace(/[^a-z\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return SILENCE_HALLUCINATION.test(cleaned);
}

/** True when the loudest block never reached the speech detector. */
export function audioBelowSpeech(peak, threshold) {
  const level = Number(peak);
  const gate = Number(threshold);
  if (!Number.isFinite(level)) return true;
  if (!Number.isFinite(gate) || gate <= 0) return level <= 0;
  return level < gate;
}

export function normalizeTranscript(text) {
  const cleaned = String(text || "").replace(/\s+/g, " ").trim();
  if (!cleaned || BLANK.test(cleaned)) return "";
  return cleaned;
}

/**
 * True when the transcript is empty or only non-speech tags such as
 * "(keyboard clicking)", "[BLANK_AUDIO]", "[Music]", or "*sigh*".
 * Real words outside those tags still count as a question.
 */
export function isNonSpeechTranscript(text) {
  const cleaned = String(text || "").replace(/\s+/g, " ").trim();
  if (!cleaned) return true;
  const words = cleaned
    .replace(/\([^)]*\)/g, " ")
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/\*[^*]*\*/g, " ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
  return words.length === 0;
}

/** Whisper's check: raw bytes divided by the zlib size. Repetition compresses tightly. */
export function compressionRatio(text) {
  const raw = Buffer.from(String(text || ""), "utf8");
  if (raw.length === 0) return 0;
  const compressed = zlib.deflateSync(raw);
  if (compressed.length === 0) return 0;
  return raw.length / compressed.length;
}

/**
 * True when Whisper's text is stuck, mostly not Latin, or unusually
 * repetitive. The caller re-runs the audio on the English CPU model.
 */
export function transcriptProblems(text) {
  const cleaned = String(text || "").replace(/\s+/g, " ").trim();
  const reasons = [];
  if (!cleaned) return { junk: true, reasons: ["empty"], compressionRatio: 0 };

  const words = cleaned.split(/\s+/);
  let run = 1;
  for (let index = 1; index < words.length; index += 1) {
    if (words[index].toLocaleLowerCase() === words[index - 1].toLocaleLowerCase()) {
      run += 1;
      if (run > REPEAT_LIMIT) {
        reasons.push("repeat");
        break;
      }
    } else {
      run = 1;
    }
  }

  const letters = [...cleaned].filter((char) => /\p{L}/u.test(char));
  if (letters.length >= 8) {
    const nonLatin = letters.filter((char) => !/\p{Script=Latin}/u.test(char)).length;
    if (nonLatin / letters.length > NON_LATIN_LIMIT) reasons.push("script");
  }

  const ratio = compressionRatio(cleaned);
  if (ratio > COMPRESSION_LIMIT) reasons.push("compression");
  return { junk: reasons.length > 0, reasons, compressionRatio: ratio };
}

/**
 * whisper.cpp prints a few status lines and sometimes a timestamp prefix.
 * Keep the words.
 */
export function cleanWhisperOutput(text) {
  return String(text || "")
    .split(/\r?\n/)
    .map((line) => line.replace(/^\[[^\]]+\]\s*/, "").trim())
    .filter((line) => line && !/^whisper_/i.test(line) && !/^ggml_/i.test(line))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}
