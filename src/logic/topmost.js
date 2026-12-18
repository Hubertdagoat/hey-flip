/**
 * Keep Flip above other windows without a heavy check.
 *
 * The 5 second pass only reads isAlwaysOnTop(). It does not call into
 * Windows. Show, blur, display changes, a bounds change, and the bubble
 * opening are what put the flag back. "floating" stays above normal
 * windows. The screen-saver band is not used.
 */

export const TOPMOST_LEVEL = "floating";
export const TOPMOST_CHECK_MS = 5000;

/**
 * Dropping the flag makes Windows rebuild the desktop. A screen capture
 * started in that window then takes several seconds. Blur, the thinking
 * bubble, and bounds changes happen on the way into a capture, so they
 * only set the flag back on when it is actually off. Show and display
 * changes may still toggle.
 */
export function topmostAllowsToggle(reason, { capturing = false } = {}) {
  if (capturing) return false;
  const name = String(reason || "");
  return name === "show" || name === "ready-to-show" || name.startsWith("display");
}

/**
 * `force` is an event that may toggle. The interval passes force false,
 * so a window that is already on top costs one boolean. A repeated
 * set(true) does nothing when Electron already has the flag, so a toggle
 * is used only where it will not land on a capture.
 */
export function topmostPlan({ reported = true, force = false } = {}) {
  void force;
  const lost = reported === false;
  if (!lost) return { steps: [], restore: false };
  return { steps: [{ on: true, level: TOPMOST_LEVEL }], restore: true };
}

/**
 * A per-monitor scale change, or a topmost/click-through toggle, can make
 * getSize() report the page multiplied by the scale for one frame. Writing
 * that back shrinks Flip from the top-left. It is not a real resize.
 */
export function falseDpiSize(observed, page, dpr) {
  const scale = Number(dpr) || 1;
  if (!(scale > 1.01) || !observed || !page) return false;
  const near = (value, target) => Math.abs(Math.round(Number(value)) - Math.round(target)) <= 2;
  const grown = near(observed.width, page.width * scale) && near(observed.height, page.height * scale);
  const shrunk = near(observed.width, page.width / scale) && near(observed.height, page.height / scale);
  return grown || shrunk;
}

/** Whether the native frame left the fixed page or the zoom factor. */
export function frameDrift({ width, height, zoom = 1, page, dpr = 1 } = {}) {
  const echo = falseDpiSize({ width, height }, page, dpr);
  const widthOff = !echo && Math.abs(Math.round(Number(width)) - page.width) > 8;
  const heightOff = !echo && Math.abs(Math.round(Number(height)) - page.height) > 8;
  const zoomOff = Math.abs(Number(zoom) - 1) > 0.01;
  return { echo, widthOff, heightOff, zoomOff, pin: widthOff || heightOff || zoomOff };
}

export function frameLog({ reason, x, y, width, height, zoom, focused, dpr } = {}) {
  const zoomText = Number.isFinite(Number(zoom)) ? Number(zoom).toFixed(2) : "?";
  const dprText = Number.isFinite(Number(dpr)) ? Number(dpr).toFixed(2) : "?";
  return `Window: frame ${reason} x=${Math.round(x)} y=${Math.round(y)} w=${Math.round(width)} h=${Math.round(height)} zoom=${zoomText} focus=${focused ? "yes" : "no"} dpr=${dprText}.`;
}

/**
 * The renderer reports `{ width, height, dpr }`. A size within 8 px of the
 * page is DIP rounding while the window moves, not a mismatch. NaN is ignored.
 */
export const PIN_QUIET_MS = 300;
export const PIN_GAP_MS = 500;

/**
 * Whether this frame may call setBounds. A drag, the 300 ms after it, a
 * resize that is only the window moving, and anything inside 8 px do not.
 */
export function pinAction({
  reason = "resize",
  width,
  height,
  zoom = 1,
  page,
  dpr = 1,
  dragging = false,
  quietMs = Infinity,
  sincePinMs = Infinity,
  moved = false,
} = {}) {
  if (dragging || quietMs < PIN_QUIET_MS) return { bounds: false, why: "drag" };
  if (sincePinMs < PIN_GAP_MS) return { bounds: false, why: "throttle" };
  const drift = frameDrift({ width, height, zoom, page, dpr });
  if (reason === "resize" && moved && !drift.pin) return { bounds: false, why: "move" };
  if (!drift.pin) return { bounds: false, why: "steady" };
  return { bounds: Boolean(drift.widthOff || drift.heightOff), zoom: Boolean(drift.zoomOff), why: "drift" };
}

/** setBounds calls a drag would make. Rounding frames must produce none. */
export function dragPinWrites(frames, page) {
  const writes = [];
  for (const frame of frames || []) {
    const action = pinAction({
      reason: "resize",
      width: frame.width,
      height: frame.height,
      zoom: frame.zoom ?? 1,
      page,
      dpr: frame.dpr ?? 1.25,
      dragging: frame.dragging !== false,
      moved: true,
    });
    if (action.bounds) writes.push({ ...frame, action });
  }
  return writes;
}

export function acceptViewport({ width, height, dpr } = {}, page) {
  const rawWidth = Number(width);
  const rawHeight = Number(height);
  const scale = Number(dpr);
  if (!Number.isFinite(rawWidth) || !Number.isFinite(rawHeight)) {
    return { accept: true, valid: false, width: null, height: null, dpr: Number.isFinite(scale) ? scale : null };
  }
  const nextWidth = Math.round(rawWidth);
  const nextHeight = Math.round(rawHeight);
  const matches = Math.abs(nextWidth - page.width) <= 8 && Math.abs(nextHeight - page.height) <= 8;
  return {
    accept: matches,
    valid: true,
    width: nextWidth,
    height: nextHeight,
    dpr: Number.isFinite(scale) ? scale : 1,
  };
}

export function topmostLog(reason) {
  const why = String(reason || "check").slice(0, 40);
  return `Window: topmost restored (${why}).`;
}
