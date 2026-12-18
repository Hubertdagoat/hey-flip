/**
 * Turn an answer into something a voice can say, and into the bubble text.
 * Markdown comes off. Links, citation markers, and "Sources:" lines are
 * removed. Numbers stay digits so "version 2" and "3.14" are still spoken.
 */

const URL_PATTERN = /\b(?:https?:\/\/|www\.)[^\s)]+/gi
const SOURCE_LINE = /^[ \t]*(?:sources?|citations?)\s*:[^\n]*$/gim
const SOURCE_TAIL = /(?:^|(?<=[.!?])\s+)(?:sources?|citations?)\s*:\s*.+$/gim

/** Spoken answers stop after this many sentences. */
export const ANSWER_SENTENCE_LIMIT = 5;

/**
 * Keep the first sentences and drop the rest. Decimal points stay inside
 * numbers, so "$12.50 today. Then it fell." is two sentences, not three.
 */
export function capSpokenAnswer(text, max = ANSWER_SENTENCE_LIMIT) {
  const source = String(text || "").trim();
  if (!source) return "";
  const limit = Math.max(1, Number(max) || ANSWER_SENTENCE_LIMIT);
  const protectedText = source.replace(/(\d)\.(\d)/g, "$1\u0000$2");
  const pieces = protectedText
    .split(/(?<=[.!?])\s+|\n+/)
    .map((piece) => piece.replace(/\u0000/g, ".").trim())
    .filter(Boolean);
  if (!pieces.length) return "";
  return pieces.slice(0, limit).join(" ");
}

export function prepareSpeechText(text) {
  let spoken = String(text || "");
  spoken = spoken.replace(/```[\s\S]*?```/g, " ");
  spoken = spoken.replace(/`([^`]*)`/g, "$1");
  spoken = spoken.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
  spoken = spoken.replace(URL_PATTERN, " ");
  spoken = spoken.replace(/<cite\b[^>]*>[\s\S]*?<\/cite>/gi, " ");
  spoken = spoken.replace(/<\/?cite\b[^>]*>/gi, " ");
  spoken = spoken.replace(/\s*\[\^\d+\]/g, "");
  spoken = spoken.replace(/\s*【[^】]*】/g, " ");
  spoken = spoken.replace(/\s*\[\d+\]/g, "");
  spoken = spoken.replace(SOURCE_LINE, " ");
  spoken = spoken.replace(SOURCE_TAIL, " ");
  spoken = spoken.replace(/^#{1,6}\s+/gm, "");
  spoken = spoken.replace(/[*_~]{1,3}([^*_~]+)[*_~]{1,3}/g, "$1");
  spoken = spoken.replace(/[*_~#]+/g, " ");
  spoken = spoken.replace(/^\s*[-*+]\s+/gm, "");
  spoken = spoken.replace(/^\s*\d+\.\s+/gm, "");
  spoken = spoken.replace(/\s+/g, " ").trim();
  return spoken;
}

function packWords(text, limit) {
  const words = text.split(/\s+/).filter(Boolean);
  const packed = [];
  let bucket = "";
  for (const word of words) {
    const next = bucket ? `${bucket} ${word}` : word;
    if (next.length > limit && bucket) {
      packed.push(bucket);
      bucket = word;
    } else {
      bucket = next;
    }
  }
  if (bucket) packed.push(bucket);
  return packed;
}

/** A long sentence is cut near a comma so the first piece can be spoken quickly. */
export const SPEECH_CHUNK_CHARS = 150;

function packClauses(clauses, limit) {
  const packed = [];
  let bucket = "";
  for (const clause of clauses) {
    const piece = clause.trim();
    if (!piece) continue;
    if (piece.length > limit) {
      if (bucket) packed.push(bucket);
      bucket = "";
      packed.push(...packWords(piece, limit));
      continue;
    }
    const next = bucket ? `${bucket} ${piece}` : piece;
    if (next.length > limit && bucket) {
      packed.push(bucket);
      bucket = piece;
    } else {
      bucket = next;
    }
  }
  if (bucket) packed.push(bucket);
  return packed;
}

/**
 * Split on sentence endings. Decimal points stay inside the number, so
 * "3.14 is pi" is one sentence until the real period. A sentence longer
 * than about 150 characters is split at a comma, semicolon, or colon.
 */
export function splitSentences(text) {
  const source = String(text || "").trim();
  if (!source) return [];
  const protectedText = source.replace(/(\d)\.(\d)/g, "$1\u0000$2");
  const pieces = protectedText.split(/(?<=[.!?])\s+|\n+/);
  const sentences = [];
  for (const piece of pieces) {
    const restored = piece.replace(/\u0000/g, ".").trim();
    if (!restored) continue;
    if (restored.length <= SPEECH_CHUNK_CHARS) {
      sentences.push(restored);
      continue;
    }
    const clauses = restored.split(/(?<=[,;:])\s+/);
    sentences.push(...packClauses(clauses, SPEECH_CHUNK_CHARS));
  }
  return sentences;
}
