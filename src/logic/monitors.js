/**
 * Monitor numbers and "which screen did they mean?"
 *
 * Numbering rule (stable, and what the startup flash shows):
 *   1 is always the primary display.
 *   Every other display follows, left to right, then top to bottom.
 * So on a desk whose primary is the lower screen, the screen above it is
 * 2 and a screen to the right is 3. Spoken "monitor 2" uses this number,
 * not Windows' DISPLAY2. The sentence parser lives in monitor-parse.js.
 */

/**
 * @param {Array<{ id?: unknown, primary?: boolean, bounds: { x: number, y: number, width: number, height: number } }>} displays
 * @returns {Array<{ number: number, display: object }>}
 */
export function sortDisplays(displays) {
  const list = displays || [];
  if (!list.length) return [];
  const primary = primaryDisplay(list);
  const rest = list
    .filter((display) => display !== primary && display.id !== primary.id)
    .sort((a, b) => a.bounds.x - b.bounds.x || a.bounds.y - b.bounds.y);
  return [primary, ...rest].map((display, index) => ({ number: index + 1, display }));
}

/**
 * 1-based monitor number under a point, or null if the point is in a gap.
 * `x` and `y` use the same units as `display.bounds` (DIP pixels in Electron).
 */
export function numberAtPoint(numbered, x, y) {
  const hit = numbered.find(({ display }) => {
    const box = display.bounds;
    return x >= box.x && x < box.x + box.width && y >= box.y && y < box.y + box.height;
  });
  return hit ? hit.number : null;
}

export function pointOnAnyDisplay(numbered, x, y) {
  return numberAtPoint(numbered, x, y) != null;
}

/** Electron DIP rectangle Flip is allowed to occupy. Prefer the work area so the taskbar is left alone. */
export function workAreaOf(display) {
  return display.workArea || display.bounds;
}

/**
 * The primary display is the one Electron marks, otherwise the one that
 * contains the origin (0, 0). All coordinates here are DIPs, the same
 * units as BrowserWindow.setBounds. Do not mix in physical pixels.
 */
export function primaryDisplay(displays) {
  return (
    displays.find((display) => display.primary) ||
    displays.find((display) => {
      const box = display.bounds;
      return box.x <= 0 && box.y <= 0 && box.x + box.width > 0 && box.y + box.height > 0;
    }) ||
    displays[0]
  );
}

export function intersectionArea(rect, area) {
  const left = Math.max(rect.x, area.x);
  const top = Math.max(rect.y, area.y);
  const right = Math.min(rect.x + rect.width, area.x + area.width);
  const bottom = Math.min(rect.y + rect.height, area.y + area.height);
  return Math.max(0, right - left) * Math.max(0, bottom - top);
}

/**
 * Position for a drag step. Width and height always come from the logical
 * content size, never from getBounds() after a move.
 *
 * On Windows, setBounds while crossing monitors with different scale
 * factors makes getBounds() report a larger size. Writing that size back
 * grows the window again on the next move. Callers must setPosition
 * during the drag and re-apply this size afterwards.
 */
export function rectForDrag({ x, y, logicalSize }) {
  return {
    x: Math.round(x),
    y: Math.round(y),
    width: logicalSize.width,
    height: logicalSize.height,
  };
}

/**
 * One drag step. Position comes from the cursor in DIP minus the grab
 * offset. The size is not part of the call: the OS lock holds it.
 */
export function dragPosition({ cursorX, cursorY, offsetX, offsetY }) {
  return {
    method: "setPosition",
    x: Math.round(Number(cursorX) - Number(offsetX)),
    y: Math.round(Number(cursorY) - Number(offsetY)),
  };
}

/** OS lock so a mixed-DPI move cannot grow the frame. */
export function pageSizeLock(page) {
  return {
    resizable: false,
    minWidth: page.width,
    minHeight: page.height,
    maxWidth: page.width,
    maxHeight: page.height,
    aspect: page.width / page.height,
  };
}

/**
 * The size to write back after Windows reports a DPI-scaled getBounds().
 * Always the logical content size, so repeated monitor crossings cannot grow it.
 */
export function commitSize(logicalSize, observedSize) {
  return {
    width: logicalSize.width,
    height: logicalSize.height,
    grew: observedSize.width !== logicalSize.width || observedSize.height !== logicalSize.height,
  };
}

/** DIP inset so a fitted window is not flush with the taskbar or a screen edge. */
export const CONTENT_FIT_MARGIN = 16;

/**
 * The spider image sits this many CSS pixels above the bottom of the page.
 * The stage padding is the same in every state, so bubble height never moves him.
 */
export const SPIDER_BOTTOM_INSET = 9;

/** Every story web (thinking and answering) uses this box. Thinking hard's size. */
export const STORY_BUBBLE = { width: 550, height: 420 };

/**
 * One window for every state. 562×651 is the story page (web plus spider).
 * The extra 54px is the menu row, empty until a menu opens. The spider stays
 * on the bottom edge, so listening and thinking do not move him or the window.
 */
export const FLIP_PAGE = { width: 562, height: 705 };

/** A content-size report never moves the fixed page. Parking and dragging do. */
export function fixedPagePlan({ anchor, reported }) {
  const placed = placeAtAnchor({ anchor, ...FLIP_PAGE });
  const width = Math.round(Number(reported?.width));
  const height = Math.round(Number(reported?.height));
  const same = width === FLIP_PAGE.width && height === FLIP_PAGE.height;
  return {
    action: "hold",
    bounds: { x: placed.x, y: placed.y, width: placed.width, height: placed.height },
    spider: placed.spiderScreen,
    reason: same ? "unchanged" : "fixed-page",
  };
}

export function storyBubbleSize() {
  return { width: STORY_BUBBLE.width, height: STORY_BUBBLE.height };
}

/**
 * Spider bottom-center inside a page of this size.
 * Derived from the size, not from a layout read, so a bubble resize cannot
 * report a stale offset. `scaleFactor` is ignored: the numbers are already DIP.
 */
export function spiderPoint(width, height, scaleFactor = 1) {
  void scaleFactor;
  const w = Math.round(Number(width));
  const h = Math.round(Number(height));
  return {
    spiderX: Math.round(w / 2),
    spiderY: h - SPIDER_BOTTOM_INSET,
  };
}

/**
 * A content-size report that is the size we just applied, multiplied or
 * divided by the monitor scale. Writing that back moves Flip again.
 * Scale 1 has no echo. Differences of a couple of pixels are the same size.
 */
export function isScaledEcho(reported, applied, scaleFactor) {
  const scale = Number(scaleFactor) || 1;
  if (!applied || !(scale > 1.01)) return false;
  const width = Math.round(Number(reported?.width));
  const height = Math.round(Number(reported?.height));
  if (!Number.isFinite(width) || !Number.isFinite(height)) return false;
  return [scale, 1 / scale].some((ratio) => {
    return Math.abs(width - Math.round(applied.width * ratio)) <= 2
      && Math.abs(height - Math.round(applied.height * ratio)) <= 2;
  });
}

/**
 * Window operations for a resize. The minimum is never raised to the new
 * size before the bounds write: on Windows that grows the window from its
 * top-left, so a taller bubble drops the spider. There is one bounds write.
 * Minimum and maximum are tightened only after that write.
 */
export function boundsWrites({ current, next }) {
  const rect = {
    x: Math.round(Number(next?.x)),
    y: Math.round(Number(next?.y)),
    width: Math.round(Number(next?.width)),
    height: Math.round(Number(next?.height)),
  };
  const writes = [];
  const haveCurrent = current
    && Number.isFinite(current.width)
    && Number.isFinite(current.height);
  if (haveCurrent) {
    const maxW = Math.max(current.width, rect.width);
    const maxH = Math.max(current.height, rect.height);
    const minW = Math.min(current.width, rect.width);
    const minH = Math.min(current.height, rect.height);
    if (current.width !== maxW || current.height !== maxH) {
      writes.push({ op: "maximum", width: maxW, height: maxH });
    }
    if (current.width !== minW || current.height !== minH) {
      writes.push({ op: "minimum", width: minW, height: minH });
    }
  }
  writes.push({ op: "bounds", ...rect });
  writes.push({ op: "minimum", width: rect.width, height: rect.height });
  writes.push({ op: "maximum", width: rect.width, height: rect.height });
  return writes;
}

/**
 * Where a reported page size should put the window. The spider stays on
 * `anchor`. A repeat of the current bounds, or a DPI-scaled echo of them,
 * is not a move.
 */
export function contentMove({ anchor, current, reported, scaleFactor = 1 }) {
  const width = Math.round(Number(reported?.width));
  const height = Math.round(Number(reported?.height));
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 40 || height < 40) {
    return { action: "ignore", reason: "size" };
  }
  if (current && isScaledEcho({ width, height }, current, scaleFactor)) {
    return { action: "ignore", reason: "dpi-echo" };
  }
  const placed = placeAtAnchor({ anchor, width, height, scaleFactor });
  const bounds = { x: placed.x, y: placed.y, width: placed.width, height: placed.height };
  if (
    current
    && bounds.x === current.x
    && bounds.y === current.y
    && bounds.width === current.width
    && bounds.height === current.height
  ) {
    return { action: "ignore", reason: "unchanged" };
  }
  return {
    action: "move",
    bounds,
    spider: placed.spiderScreen,
    writes: boundsWrites({ current, next: bounds }),
  };
}

/**
 * Window bounds that keep the spider on `anchor` for this page size.
 * Identical at 100%, 125%, and 150% because nothing is multiplied by scale.
 */
export function placeAtAnchor({ anchor, width, height, scaleFactor = 1 }) {
  const w = Math.round(Number(width));
  const h = Math.round(Number(height));
  const { spiderX, spiderY } = spiderPoint(w, h, scaleFactor);
  const x = Math.round(Number(anchor.x)) - spiderX;
  const y = Math.round(Number(anchor.y)) - spiderY;
  return {
    x,
    y,
    width: w,
    height: h,
    spiderX,
    spiderY,
    spiderScreen: { x: x + spiderX, y: y + spiderY },
  };
}

/**
 * The window size for a measured page, in the same DIP pixels as the work
 * area. CSS pixels and BrowserWindow sizes are both DIP, so 125% and 150%
 * are already accounted for by the work area Electron reports. Do not
 * multiply by scaleFactor.
 *
 * Returns null for a bogus measurement. A size that fits is kept. A size
 * that would leave the screen is clamped; it is not discarded.
 */
export function fitContentSize(requested, workArea, margin = CONTENT_FIT_MARGIN) {
  const width = Math.round(Number(requested?.width));
  const height = Math.round(Number(requested?.height));
  if (!Number.isFinite(width) || !Number.isFinite(height)) return null;
  if (width < 40 || height < 40) return null;
  const areaW = Number(workArea?.width);
  const areaH = Number(workArea?.height);
  if (!Number.isFinite(areaW) || !Number.isFinite(areaH) || areaW < 80 || areaH < 80) return null;
  const maxWidth = Math.max(40, Math.floor(areaW - margin * 2));
  const maxHeight = Math.max(40, Math.floor(areaH - margin * 2));
  const fittedWidth = Math.min(width, maxWidth);
  const fittedHeight = Math.min(height, maxHeight);
  return {
    width: fittedWidth,
    height: fittedHeight,
    maxWidth,
    maxHeight,
    clamped: fittedWidth !== width || fittedHeight !== height,
  };
}

/**
 * Window origin that puts the spider's bottom-center on `anchor`.
 * `spiderX` and `spiderY` are that point inside the page, in DIP.
 * The result is not pulled onto the work area: Flip stays on the anchor,
 * and the bubble is what moves.
 */
export function anchorWindow({ anchor, width, height, spiderX, spiderY }) {
  const sx = Number(spiderX);
  const sy = Number(spiderY);
  const w = Math.round(Number(width));
  const h = Math.round(Number(height));
  const x = Math.round(Number(anchor.x) - sx);
  const y = Math.round(Number(anchor.y) - sy);
  return {
    x,
    y,
    width: w,
    height: h,
    spiderScreen: { x: x + sx, y: y + sy },
  };
}

/**
 * How far to slide the spider inside the page so the bubble comes back
 * onto the work area. Positive moves him right (bubble shifts left on
 * screen). The anchor does not move. Scale is already in the DIP work area.
 */
export function bubbleNudge({
  anchor,
  width,
  spiderX,
  workArea,
  margin = CONTENT_FIT_MARGIN,
}) {
  const w = Math.round(Number(width));
  const areaW = Number(workArea?.width);
  const areaH = Number(workArea?.height);
  if (!Number.isFinite(areaW) || !Number.isFinite(areaH)) return 0;
  const left = workArea.x + margin;
  const right = workArea.x + areaW - margin;
  const naturalX = Number(spiderX);
  const idealX = anchor.x - naturalX;
  const overflowRight = idealX + w - right;
  const overflowLeft = left - idealX;
  let nudgeX = 0;
  if (overflowRight > 1 && overflowLeft <= 1) nudgeX = overflowRight;
  else if (overflowLeft > 1 && overflowRight <= 1) nudgeX = -overflowLeft;
  const maxRight = Math.max(0, w - naturalX);
  const maxLeft = Math.max(0, naturalX);
  if (nudgeX > 0) nudgeX = Math.min(nudgeX, maxRight);
  if (nudgeX < 0) nudgeX = Math.max(nudgeX, -maxLeft);
  return Math.round(nudgeX);
}

/**
 * Keep the window's bottom-right corner when the bubble opens, then pull
 * the whole rectangle inside the work area.
 */
export function placeContentWindow({
  x,
  y,
  currentWidth,
  currentHeight,
  fitted,
  workArea,
  margin = CONTENT_FIT_MARGIN,
}) {
  const next = {
    x: Math.round(Number(x) + Number(currentWidth) - fitted.width),
    y: Math.round(Number(y) + Number(currentHeight) - fitted.height),
    width: fitted.width,
    height: fitted.height,
  };
  const inset = {
    x: workArea.x + margin,
    y: workArea.y + margin,
    width: Math.max(40, workArea.width - margin * 2),
    height: Math.max(40, workArea.height - margin * 2),
  };
  return clampWindow(next, [{ bounds: inset, workArea: inset }]) || next;
}

/**
 * Story-web box inside a window that also has to show Flip.
 * Design size on a roomy screen. On a short or narrow work area the box
 * shrinks so the rim, knots, curl, and thread stay inside the window.
 */
export function storyBubbleBox({
  windowWidth,
  windowHeight,
  chromeHeight,
  designWidth = 550,
  designMin = 490,
  designMax = 720,
  pad = 16,
} = {}) {
  const availW = Math.max(160, Math.floor(Number(windowWidth) - pad));
  const availH = Math.max(160, Math.floor(Number(windowHeight) - Number(chromeHeight) - 4));
  const width = Math.min(designWidth, availW);
  const maxHeight = Math.min(designMax, availH);
  const minHeight = Math.min(designMin, maxHeight);
  return { width, minHeight, maxHeight };
}

/**
 * The visible spider inside the fixed 562x705 page, in CSS pixels.
 * .stage pads the bottom by 8px, .sprite is 260px wide, and flip.png is
 * 960x805, so the sprite is 260 x 218 (260 * 805 / 960). It is centered
 * horizontally: left (562 - 260) / 2 = 151. Bottom 705 - 8 = 697, top 479.
 * Everything else in the page (the area above him, the side margins) is
 * transparent and may hang off a monitor.
 */
export const SPIDER_BOX = { left: 151, top: 479, width: 260, height: 218 };

function spiderRectOf(rect) {
  return {
    x: rect.x + SPIDER_BOX.left,
    y: rect.y + SPIDER_BOX.top,
    width: SPIDER_BOX.width,
    height: SPIDER_BOX.height,
  };
}

/** True when every part of the spider lies on some work area (monitors that touch count together). */
function spiderCovered(spider, areas) {
  let pieces = [{ x1: spider.x, y1: spider.y, x2: spider.x + spider.width, y2: spider.y + spider.height }];
  for (const area of areas) {
    const next = [];
    for (const piece of pieces) {
      const ix1 = Math.max(piece.x1, area.x);
      const iy1 = Math.max(piece.y1, area.y);
      const ix2 = Math.min(piece.x2, area.x + area.width);
      const iy2 = Math.min(piece.y2, area.y + area.height);
      if (ix1 >= ix2 || iy1 >= iy2) {
        next.push(piece);
        continue;
      }
      if (piece.y1 < iy1) next.push({ x1: piece.x1, y1: piece.y1, x2: piece.x2, y2: iy1 });
      if (iy2 < piece.y2) next.push({ x1: piece.x1, y1: iy2, x2: piece.x2, y2: piece.y2 });
      if (piece.x1 < ix1) next.push({ x1: piece.x1, y1: iy1, x2: ix1, y2: iy2 });
      if (ix2 < piece.x2) next.push({ x1: ix2, y1: iy1, x2: piece.x2, y2: iy2 });
    }
    pieces = next;
    if (!pieces.length) return true;
  }
  return pieces.length === 0;
}

function clampSpiderInto(spider, area) {
  const maxX = area.x + Math.max(0, area.width - spider.width);
  const maxY = area.y + Math.max(0, area.height - spider.height);
  return {
    x: Math.min(Math.max(spider.x, area.x), maxX),
    y: Math.min(Math.max(spider.y, area.y), maxY),
  };
}

function distanceToArea(px, py, area) {
  const nx = Math.min(Math.max(px, area.x), area.x + area.width);
  const ny = Math.min(Math.max(py, area.y), area.y + area.height);
  return Math.hypot(px - nx, py - ny);
}

/**
 * Where a released drag parks Flip. Only the visible spider has to stay on
 * screen; the transparent page around him may overhang a monitor edge.
 * Returns the dropped position unchanged when the whole spider lies on the
 * monitors, even if it straddles two monitors that touch. Otherwise the
 * spider is pulled onto the work area it overlaps most, or, when it is in a
 * gap between monitors, onto the closest work area. The size is returned
 * unchanged. Never falls back to an old spot.
 */
export function clampDropToSpider(rect, displays) {
  const keep = { x: Math.round(rect.x), y: Math.round(rect.y), width: rect.width, height: rect.height };
  const list = displays || [];
  if (!list.length) return keep;
  const spider = spiderRectOf(rect);
  const areas = list.map(workAreaOf);
  if (spiderCovered(spider, areas)) return keep;

  let best = null;
  let bestOverlap = 0;
  for (const area of areas) {
    const overlap = intersectionArea(spider, area);
    if (overlap > bestOverlap) {
      bestOverlap = overlap;
      best = area;
    }
  }
  if (!best) {
    const cx = spider.x + spider.width / 2;
    const cy = spider.y + spider.height / 2;
    let bestDistance = Infinity;
    for (const area of areas) {
      const distance = distanceToArea(cx, cy, area);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = area;
      }
    }
  }
  const fitted = clampSpiderInto(spider, best);
  const parked = {
    x: Math.round(rect.x + fitted.x - spider.x),
    y: Math.round(rect.y + fitted.y - spider.y),
    width: rect.width,
    height: rect.height,
  };
  return parked;
}

/**
 * Clamp only the position. The size passed in is returned unchanged so a
 * release-clamp cannot adopt a DPI-scaled read-back.
 * Returns null when the window misses every work area.
 */
export function clampPosition(rect, displays) {
  const fitted = clampWindow(rect, displays);
  if (!fitted) return null;
  return {
    x: fitted.x,
    y: fitted.y,
    width: rect.width,
    height: rect.height,
  };
}

/**
 * Pull a window fully inside the work area it overlaps most.
 * Returns null when the rectangle misses every display, so the caller
 * can fall back instead of leaving Flip in a gap.
 *
 * Do not feed this a size you just read from the window after a cross-monitor
 * move. Pass the logical content size. See rectForDrag and commitSize.
 */
export function clampWindow(rect, displays) {
  let best = null;
  let bestArea = 0;
  for (const display of displays) {
    const area = workAreaOf(display);
    const overlap = intersectionArea(rect, area);
    if (overlap > bestArea) {
      bestArea = overlap;
      best = area;
    }
  }
  if (!best) return null;

  const width = Math.min(rect.width, best.width);
  const height = Math.min(rect.height, best.height);
  const minX = best.x;
  const maxX = best.x + best.width - width;
  const minY = best.y;
  const maxY = best.y + best.height - height;
  return {
    x: Math.round(Math.min(Math.max(rect.x, Math.min(minX, maxX)), Math.max(minX, maxX))),
    y: Math.round(Math.min(Math.max(rect.y, Math.min(minY, maxY)), Math.max(minY, maxY))),
    width,
    height,
  };
}

/** Bottom-right of a display's work area, with the whole window on screen. */
export function bottomRightOf(display, windowSize, margin = 16) {
  const area = workAreaOf(display);
  const width = Math.min(windowSize.width, area.width);
  const height = Math.min(windowSize.height, area.height);
  return {
    x: Math.round(area.x + Math.max(0, area.width - width - margin)),
    y: Math.round(area.y + Math.max(0, area.height - height - margin)),
    width,
    height,
  };
}

/**
 * Where Flip's window should open, in DIP pixels.
 *
 * A saved position that still touches a work area is clamped so the whole
 * window is visible. A saved position in a gap (or above every screen)
 * is discarded and Flip goes to the primary display's bottom-right.
 * With no saved position, he goes to the bottom-right of characterMonitor.
 */
export function chooseStartPosition({ displays, settings, windowSize, margin = 16 }) {
  const list = displays || [];
  if (!list.length) {
    return { x: 0, y: 0, width: windowSize.width, height: windowSize.height, reason: "no-displays" };
  }

  const saved = settings?.windowPosition;
  if (saved && Number.isFinite(saved.x) && Number.isFinite(saved.y)) {
    const rect = { x: saved.x, y: saved.y, width: windowSize.width, height: windowSize.height };
    const windowArea = Math.max(1, rect.width * rect.height);
    let bestOverlap = 0;
    for (const display of list) bestOverlap = Math.max(bestOverlap, intersectionArea(rect, workAreaOf(display)));
    // A few pixels of overlap (the saved point above the upper monitor)
    // is not "on screen". Most of the window has to land on a work area.
    if (bestOverlap >= windowArea * 0.5) {
      const clamped = clampWindow(rect, list);
      if (clamped) return { ...clamped, reason: "saved" };
    }
    const home = bottomRightOf(primaryDisplay(list), windowSize, margin);
    return { ...home, reason: "saved-offscreen" };
  }

  const numbered = sortDisplays(list);
  const wanted = numbered.find((item) => item.number === settings?.characterMonitor) || numbered[0];
  const home = bottomRightOf(wanted.display, windowSize, margin);
  return { ...home, reason: "monitor-default" };
}

export function describeDisplays(displays) {
  return (displays || []).map((display) => {
    const bounds = display.bounds;
    const work = workAreaOf(display);
    const role = display.primary ? "primary " : "";
    const scale = display.scaleFactor == null ? "?" : display.scaleFactor;
    return `${role}${display.id} scale=${scale} bounds=${bounds.x},${bounds.y} ${bounds.width}x${bounds.height} work=${work.x},${work.y} ${work.width}x${work.height}`;
  }).join(" | ");
}

/** Flip's number for an Electron display, matched by object or id. */
export function numberForDisplay(numbered, display) {
  if (!display) return null;
  const hit = (numbered || []).find((item) => item.display === display || String(item.display?.id) === String(display.id));
  return hit ? hit.number : null;
}

export function formatMonitorList(numbered) {
  return (numbered || []).map((item) => {
    const box = item.display?.bounds || { x: 0, y: 0, width: 0, height: 0 };
    const role = item.display?.primary ? " primary" : "";
    return `${item.number}${role} id=${item.display?.id} at ${box.x},${box.y} ${box.width}x${box.height}`;
  }).join("; ");
}

/**
 * The one monitor to screenshot.
 * A named screen that is connected is that one screen, even if the
 * sentence named several. "All monitors", no mention, or a number that
 * is not connected uses the cursor, then fallbackNumber (the display
 * nearest the pointer, or characterMonitor when that cannot be resolved).
 */
export function resolveTargets(parsed, numbered, cursor, fallbackNumber) {
  if (!numbered.length) return [];

  const listed = parsed?.mode === "listed" ? (parsed.monitors || []) : [];
  const named = listed.find((number) => numbered.some((item) => item.number === number));
  const underCursor = cursor ? numberAtPoint(numbered, cursor.x, cursor.y) : null;
  const fallback = numbered.some((item) => item.number === fallbackNumber)
    ? fallbackNumber
    : numbered[0].number;
  const chosen = named || underCursor || fallback;
  return numbered.filter((item) => item.number === chosen);
}

function skipMonitorSet(skipMonitors) {
  const skipped = new Set();
  if (!Array.isArray(skipMonitors)) return skipped;
  for (const item of skipMonitors) {
    const number = Number(item);
    if (Number.isInteger(number)) skipped.add(number);
  }
  return skipped;
}

/** Background archive: these monitors are not captured. */
export function filterSkippedMonitors(numbered, skipMonitors) {
  const skipped = skipMonitorSet(skipMonitors);
  return (numbered || []).filter((item) => !skipped.has(item.number));
}

/**
 * A mouse-chosen monitor in skipMonitors moves to the lowest-numbered
 * connected monitor that is not skipped. Named and follow-up choices
 * stay. If every monitor is skipped, the mouse monitor is kept.
 */
export function questionCaptureTargets({ reason, targets, numbered, skipMonitors } = {}) {
  const current = targets || [];
  if (reason !== "mouse" || !current.length) return { targets: current, redirected: false };
  const skipped = skipMonitorSet(skipMonitors);
  const from = current[0].number;
  if (!skipped.has(from)) return { targets: current, redirected: false };
  const replacement = (numbered || [])
    .filter((item) => !skipped.has(item.number))
    .sort((left, right) => left.number - right.number)[0];
  if (!replacement) return { targets: current, redirected: false };
  return { targets: [replacement], redirected: true, from, to: replacement.number };
}

/**
 * Pair Electron desktopCapturer sources with numbered displays.
 * Sources normally carry display_id. If none of them do (some Linux setups),
 * fall back to the same left-to-right order.
 */
export function matchSources(sources, numbered) {
  const list = sources || [];
  const anyId = list.some((source) => source.display_id !== undefined && source.display_id !== null && String(source.display_id) !== "");
  if (!anyId) {
    return numbered.map((item, index) => ({ ...item, source: list[index] || null }));
  }
  return numbered.map((item) => ({
    ...item,
    source: list.find((source) => String(source.display_id) === String(item.display.id)) || null,
  }));
}
