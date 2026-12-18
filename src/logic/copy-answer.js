/**
 * Copy copies the answer only. The "Heard:" line stays out of the clipboard.
 * The bubble stays open, and its hide clock is not restarted.
 */

export const COPY_CONFIRM_MS = 1500;

const STATUS_TEXT = new Set([
  "Listening…",
  "Thinking…",
  "Thinking fast…",
  "Thinking hard…",
  "Thinking harder…",
  "Checking X",
]);

export function canCopyAnswer(state, text) {
  if (state !== "talking" && state !== "idle") return false;
  const value = String(text || "").trim();
  return value.length > 0 && !STATUS_TEXT.has(value);
}

export function copyAnswerAction(answerText) {
  return {
    text: String(answerText || ""),
    closeBubble: false,
    resetAutoHide: false,
    confirmMs: COPY_CONFIRM_MS,
  };
}
