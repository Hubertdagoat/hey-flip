/**
 * Which monitors Flip may look at, and how to draw them in the panel.
 * Visible screens are numbered 1, 2, 3 in sortDisplays order, with no gaps.
 * A hidden screen has no voice number.
 */

export function hiddenIdSet(ids) {
  const hidden = new Set();
  for (const item of ids || []) {
    const id = String(item ?? "").trim();
    if (id) hidden.add(id);
  }
  return hidden;
}

function displayOf(item) {
  return item?.display || item;
}

/**
 * Number screens in the order they were given. Visible ones are 1, 2, 3
 * with no gaps. Hidden ones keep their place in the list and have no number.
 * If every screen is hidden, the first one stays visible as 1.
 */
export function numberDisplays(ordered, hiddenIds) {
  const list = ordered || [];
  const hidden = hiddenIdSet(hiddenIds);
  const rows = list.map((item) => {
    const display = displayOf(item);
    return { display, hidden: hidden.has(String(display?.id)) };
  });
  if (rows.length && rows.every((item) => item.hidden)) rows[0].hidden = false;
  let next = 1;
  return rows.map((item) => ({
    number: item.hidden ? null : next++,
    display: item.display,
    visible: !item.hidden,
  }));
}

export function visibleMonitors(numbered, hiddenIds) {
  return numberDisplays(numbered, hiddenIds).filter((item) => item.number != null);
}

/** Drop a hidden choice and use the first visible monitor instead. */
export function captureTargetsRespectingHidden({ targets, numbered, hiddenIds } = {}) {
  const spoken = numberDisplays(numbered, hiddenIds);
  const visible = spoken.filter((item) => item.number != null);
  const hidden = hiddenIdSet(hiddenIds);
  const kept = (targets || []).filter((item) => !hidden.has(String(displayOf(item)?.id)));
  if (kept.length) {
    return {
      targets: kept.map((item) => spoken.find((row) => String(row.display?.id) === String(displayOf(item)?.id)) || item),
      redirected: false,
    };
  }
  const fallback = visible[0] ? [visible[0]] : [];
  const from = targets?.[0]?.number;
  const to = fallback[0]?.number;
  return {
    targets: fallback,
    redirected: from != null && to != null && from !== to,
    from,
    to,
  };
}

/**
 * Hide or show one display. The last visible monitor cannot be hidden.
 * `monitors` is the current set of { id }.
 */
export function toggleMonitorVisibility(monitors, hiddenIds, id) {
  const all = (monitors || []).map((item) => String(item.id));
  const known = new Set(all);
  const hidden = hiddenIdSet(hiddenIds);
  for (const item of [...hidden]) {
    if (!known.has(item)) hidden.delete(item);
  }
  const target = String(id ?? "");
  if (!known.has(target)) return { hiddenIds: [...hidden], blocked: false };
  if (hidden.has(target)) {
    hidden.delete(target);
    return { hiddenIds: [...hidden], blocked: false, visible: true };
  }
  const visibleCount = all.filter((item) => !hidden.has(item)).length;
  if (visibleCount <= 1) {
    return { hiddenIds: [...hidden], blocked: true, visible: true };
  }
  hidden.add(target);
  return { hiddenIds: [...hidden], blocked: false, visible: false };
}

export function hiddenIdsFromChoices(monitors) {
  const list = monitors || [];
  const hiddenIds = [];
  let visible = 0;
  for (const item of list) {
    const id = String(item?.id ?? "").trim();
    if (!id) continue;
    if (item.visible === false) hiddenIds.push(id);
    else visible += 1;
  }
  if (list.length && visible < 1) {
    return { ok: false, error: "Keep at least one monitor visible.", hiddenIds: [] };
  }
  return { ok: true, error: "", hiddenIds };
}

/**
 * Place each display inside the stage, keeping the real arrangement.
 * Coordinates may be negative. Portrait and landscape share one scale.
 */
export function layoutMonitors(displays, { width, height, pad = 16, minCard = 72 } = {}) {
  const list = displays || [];
  if (!list.length || !(width > 0) || !(height > 0)) return [];
  const boxes = list.map((item) => item.bounds || { x: 0, y: 0, width: 1, height: 1 });
  const minX = Math.min(...boxes.map((box) => box.x));
  const minY = Math.min(...boxes.map((box) => box.y));
  const maxX = Math.max(...boxes.map((box) => box.x + box.width));
  const maxY = Math.max(...boxes.map((box) => box.y + box.height));
  const spanW = Math.max(1, maxX - minX);
  const spanH = Math.max(1, maxY - minY);
  const innerW = Math.max(1, width - pad * 2);
  const innerH = Math.max(1, height - pad * 2);
  let scale = Math.min(innerW / spanW, innerH / spanH);
  const shortest = Math.min(...boxes.map((box) => Math.min(box.width, box.height) * scale));
  if (shortest > 0 && shortest < minCard) {
    const boosted = scale * (minCard / shortest);
    if (spanW * boosted <= innerW + 0.01 && spanH * boosted <= innerH + 0.01) scale = boosted;
  }
  const usedW = spanW * scale;
  const usedH = spanH * scale;
  const originX = (width - usedW) / 2;
  const originY = (height - usedH) / 2;
  return list.map((item, index) => {
    const box = boxes[index];
    return {
      id: String(item.id),
      x: originX + (box.x - minX) * scale,
      y: originY + (box.y - minY) * scale,
      width: box.width * scale,
      height: box.height * scale,
    };
  });
}

export function centerOnDisplay(bounds, width, height) {
  const box = bounds || { x: 0, y: 0, width, height };
  return {
    x: Math.round(box.x + (box.width - width) / 2),
    y: Math.round(box.y + (box.height - height) / 2),
    width,
    height,
  };
}
