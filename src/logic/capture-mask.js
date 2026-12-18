/**
 * Keep Flip out of the screenshot Claude sees without hiding the live window.
 * Window and display bounds are DIP. scaleFactor is that display's DPI
 * scale. The bitmap may be smaller than the physical screen.
 */

/** Flat gray, BGRA. A neutral patch, not a second copy of the window. */
export const FLIP_MASK_BGRA = [128, 128, 128, 255];

/**
 * Pixel rectangle of Flip inside one monitor's captured bitmap.
 * Null when this display is not the one Flip is on.
 */
export function flipMaskRect({
  window,
  display,
  scaleFactor = 1,
  imageWidth,
  imageHeight,
} = {}) {
  const box = display?.bounds || display;
  const scale = Number(scaleFactor) > 0 ? Number(scaleFactor) : 1;
  if (!window || !box) return null;
  const dx = Number(box.x) || 0;
  const dy = Number(box.y) || 0;
  const dw = Number(box.width) || 0;
  const dh = Number(box.height) || 0;
  const wx = Number(window.x) || 0;
  const wy = Number(window.y) || 0;
  const ww = Number(window.width) || 0;
  const wh = Number(window.height) || 0;
  const iw = Math.round(Number(imageWidth) || 0);
  const ih = Math.round(Number(imageHeight) || 0);
  if (dw < 1 || dh < 1 || ww < 1 || wh < 1 || iw < 1 || ih < 1) return null;
  const centerX = wx + ww / 2;
  const centerY = wy + wh / 2;
  if (centerX < dx || centerY < dy || centerX >= dx + dw || centerY >= dy + dh) return null;

  const mapX = iw / (dw * scale);
  const mapY = ih / (dh * scale);
  let x = Math.round((wx - dx) * scale * mapX);
  let y = Math.round((wy - dy) * scale * mapY);
  let width = Math.round(ww * scale * mapX);
  let height = Math.round(wh * scale * mapY);
  if (x < 0) {
    width += x;
    x = 0;
  }
  if (y < 0) {
    height += y;
    y = 0;
  }
  if (x + width > iw) width = iw - x;
  if (y + height > ih) height = ih - y;
  if (width < 1 || height < 1) return null;
  return { x, y, width, height };
}

/** Fill `rect` in a tightly packed BGRA bitmap. Returns the original buffer when it cannot. */
export function paintFlipMask(bitmap, width, height, rect, color = FLIP_MASK_BGRA) {
  const w = Math.round(Number(width) || 0);
  const h = Math.round(Number(height) || 0);
  const src = Buffer.isBuffer(bitmap) ? bitmap : Buffer.from(bitmap || []);
  if (!rect || w < 1 || h < 1 || src.length < w * h * 4) return src;
  const out = Buffer.from(src);
  const x0 = Math.max(0, Math.min(w, Math.round(rect.x)));
  const y0 = Math.max(0, Math.min(h, Math.round(rect.y)));
  const x1 = Math.max(x0, Math.min(w, Math.round(rect.x + rect.width)));
  const y1 = Math.max(y0, Math.min(h, Math.round(rect.y + rect.height)));
  const [b, g, r, a] = color;
  for (let y = y0; y < y1; y += 1) {
    let offset = (y * w + x0) * 4;
    for (let x = x0; x < x1; x += 1) {
      out[offset] = b;
      out[offset + 1] = g;
      out[offset + 2] = r;
      out[offset + 3] = a;
      offset += 4;
    }
  }
  return out;
}
