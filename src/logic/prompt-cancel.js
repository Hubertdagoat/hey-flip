/**
 * Decide whether the user took back the question.
 *
 * Used after transcription on every capture path. Wake words and a leftover
 * fast or hard are stripped first, so "hey flip never mind" and an old
 * "hey flip hard never mind" cancel the same way as a plain "never mind".
 */

function cleanedPrompt(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\b(?:hey|hay|hi|eh|a)\s+(?:phillip|philip|filip|flipp|flips|flip)\b/g, " ")
    .replace(/\b(?:fast|hard)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** True when the turn should end without asking Claude or speaking. */
export function isPromptCanceled(text) {
  const cleaned = cleanedPrompt(text);
  if (!cleaned) return false;
  if (cleaned === "never mind" || cleaned === "nevermind" || cleaned === "never mind flip") return true;
  return cleaned.endsWith(" never mind") || cleaned.endsWith(" nevermind");
}
