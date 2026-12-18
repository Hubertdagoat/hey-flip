/**
 * The fixed page is mostly transparent. Those pixels pass the click through
 * to the desktop. The spider, the bubble, the listening pills, and the menus
 * keep the click.
 */

const HIT = new Set([
  "sprite",
  "bubble",
  "listen-panel",
  "listen-label",
  "menu",
  "menu-btn",
  "model-choice",
  "done",
  "button",
  "stop-speech",
  "follow",
  "copy",
  "close",
]);

export function wantsMouse(tokens) {
  for (const token of tokens || []) {
    if (HIT.has(token)) return true;
  }
  return false;
}
