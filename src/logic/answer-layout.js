/**
 * The story web is a fixed 550×420 box so Flip does not jump when the
 * answer arrives. The words have to scroll inside the hole under the
 * buttons. The scrollport is a whole number of line boxes plus the
 * padding, and it stays shorter than that hole, so the bubble's own
 * clip does not slice the last line.
 */

export const STORY_BUBBLE = {
  width: 550,
  height: 420,
  padTop: 84,
  padBottom: 150,
};

export const STORY_TEXT = {
  fontSize: 22,
  lineHeight: 1.28,
  padTop: 4,
  padX: 8,
  padBottom: 18,
  tools: 58,
};

export function storyScrollport(bubble = STORY_BUBBLE, text = STORY_TEXT) {
  const line = text.fontSize * text.lineHeight;
  const available = bubble.height - bubble.padTop - bubble.padBottom - text.tools;
  const pad = text.padTop + text.padBottom;
  const lines = Math.max(1, Math.floor((available - pad) / line));
  // Ceil to a whole pixel. A fractional max-height rounds down in layout
  // and slices the last line's descenders.
  const height = Math.ceil(pad + lines * line);
  return {
    lines,
    height,
    line,
    padTop: text.padTop,
    padBottom: text.padBottom,
    available,
  };
}

/** Wheel distance in CSS pixels. Line and page modes are not pixel deltas. */
export function answerWheelDelta(event, lineHeight = STORY_TEXT.fontSize * STORY_TEXT.lineHeight) {
  const delta = Number(event?.deltaY) || 0;
  const line = lineHeight || 28;
  if (event?.deltaMode === 1) return delta * line;
  if (event?.deltaMode === 2) return delta * line * storyScrollport().lines;
  return delta;
}
