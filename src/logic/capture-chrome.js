/**
 * What a question screenshot changes on the character window.
 *
 * Click-through and the topmost flag make getSources slow, so they come
 * off for that call only. Content protection stays off: turning it on
 * hides Flip from every capture, including OBS and Discord.
 */

export function suspendForCapture(win) {
  if (!win || win.isDestroyed?.()) return false;
  try { win.setIgnoreMouseEvents(false); } catch { /* already receiving clicks */ }
  if (win.isAlwaysOnTop?.()) win.setAlwaysOnTop(false);
  return true;
}

export function restoreAfterCapture(win, { mousePassed = true, level } = {}) {
  if (!win || win.isDestroyed?.()) return;
  win.setAlwaysOnTop(true, level);
  if (mousePassed) {
    try { win.setIgnoreMouseEvents(true, { forward: true }); } catch { /* already on */ }
  }
}
