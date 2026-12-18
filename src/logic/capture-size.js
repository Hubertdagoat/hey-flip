/**
 * How far to shrink a screenshot.
 *
 * A question sends one image. Its long edge is 1568 px, which is the size
 * Claude's vision input uses well, and the aspect ratio stays the same.
 * Background snapshots use a smaller edge on purpose. They are for later,
 * and they run every 3 seconds, so they stay cheap.
 */

export const QUESTION_LONG_EDGE = 1568;

/** One thumbnail box for every screen in a single getSources call. */
export function questionThumbnail(displays, maxLongEdge) {
  const limit = Math.max(2, Math.round(maxLongEdge) || 2);
  let width = limit;
  let height = limit;
  let sized = false;
  for (const display of displays || []) {
    const box = display?.bounds || display?.workArea || display?.size;
    const boxWidth = Number(box?.width) || 0;
    const boxHeight = Number(box?.height) || 0;
    if (boxWidth < 2 || boxHeight < 2) continue;
    const fitted = fitBox(boxWidth, boxHeight, limit);
    width = sized ? Math.max(width, fitted.width) : fitted.width;
    height = sized ? Math.max(height, fitted.height) : fitted.height;
    sized = true;
  }
  return { width, height };
}

export function pickWarmShot(images, monitor) {
  return (images || []).find((image) => image && image.monitor === monitor && image.data) || null;
}

export function fitBox(width, height, maxLongEdge) {
  const safeWidth = Math.max(1, Math.round(width));
  const safeHeight = Math.max(1, Math.round(height));
  const limit = Math.max(1, Math.round(maxLongEdge));
  const longEdge = Math.max(safeWidth, safeHeight);
  if (longEdge <= limit) return { width: safeWidth, height: safeHeight };
  const scale = limit / longEdge;
  return {
    width: Math.max(2, Math.round(safeWidth * scale)),
    height: Math.max(2, Math.round(safeHeight * scale)),
  };
}
