/**
 * Which pieces of Flip's window show for each bubble state.
 * Listening uses the web behind the spider. Every other state that has
 * text uses the answer cloud. The answer bubble can stay up after he
 * stops talking; that does not keep the listening web on.
 */

export function showListeningChrome(state) {
  return state === "listening";
}

export function showAnswerBubble(state, text) {
  if (state === "listening") return false;
  return Boolean(text);
}

/** Stop stays in the answer row. It is dimmed when nothing is being spoken. */
export function answerStopAppearance(state, text) {
  const visible = showAnswerBubble(state, text);
  return { visible, dimmed: visible && state !== "talking" };
}
