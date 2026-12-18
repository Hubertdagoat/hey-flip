/**
 * A speech cloud built from overlapping circles of a fixed radius.
 * A taller bubble adds more lobes. It never stretches the ones it has.
 */

export const CLOUD_LOBE = 48;
export const CLOUD_TAIL = 22;

function intersections(a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const d = Math.hypot(dx, dy);
  if (d < 1e-3 || d > a.r + b.r - 0.25) return null;
  const along = (a.r * a.r - b.r * b.r + d * d) / (2 * d);
  const heightSq = a.r * a.r - along * along;
  if (heightSq < 0) return null;
  const height = Math.sqrt(heightSq);
  const mx = a.x + (dx * along) / d;
  const my = a.y + (dy * along) / d;
  const ox = (-dy * height) / d;
  const oy = (dx * height) / d;
  return [
    { x: mx + ox, y: my + oy },
    { x: mx - ox, y: my - oy },
  ];
}

function farther(points, origin) {
  let best = points[0];
  let bestD = -1;
  for (const point of points) {
    const dist = (point.x - origin.x) ** 2 + (point.y - origin.y) ** 2;
    if (dist > bestD) {
      best = point;
      bestD = dist;
    }
  }
  return best;
}

function edgeCenters(x0, y0, x1, y1, radius, gap, includeEnd) {
  const length = Math.hypot(x1 - x0, y1 - y0);
  const count = Math.max(1, Math.ceil(length / gap));
  const last = includeEnd ? count : count - 1;
  const centers = [];
  for (let index = 0; index <= last; index += 1) {
    const t = index / count;
    centers.push({
      x: x0 + (x1 - x0) * t,
      y: y0 + (y1 - y0) * t,
      r: radius,
    });
  }
  return centers;
}

function dedupe(centers) {
  const out = [];
  for (const center of centers) {
    const prev = out[out.length - 1];
    if (prev && Math.hypot(prev.x - center.x, prev.y - center.y) < 1) continue;
    out.push(center);
  }
  if (out.length > 2) {
    const first = out[0];
    const last = out[out.length - 1];
    if (Math.hypot(first.x - last.x, first.y - last.y) < 1) out.pop();
  }
  return out;
}

export function cloudPath(width, height) {
  const lobe = CLOUD_LOBE;
  const tail = CLOUD_TAIL;
  const w = Math.max(width, lobe * 4);
  const h = Math.max(height, tail * 2 + lobe * 2);
  const gap = lobe * 1.82;
  const left = lobe + 3;
  const right = w - lobe - 3;
  const top = lobe + 3;
  const mid = (left + right) / 2;
  const tailBottom = h - 3;
  const tailCenterY = tailBottom - tail;
  const bottom = tailCenterY - lobe * 0.85;
  const shoulder = lobe * 1.05;

  const centers = dedupe([
    ...edgeCenters(left, top, right, top, lobe, gap, false),
    ...edgeCenters(right, top, right, bottom, lobe, gap, false),
    ...edgeCenters(right, bottom, mid + shoulder, bottom, lobe, gap, true),
    { x: mid, y: tailCenterY, r: tail },
    ...edgeCenters(mid - shoulder, bottom, left, bottom, lobe, gap, false),
    ...edgeCenters(left, bottom, left, top, lobe, gap, false),
  ]);

  const origin = {
    x: centers.reduce((sum, center) => sum + center.x, 0) / centers.length,
    y: centers.reduce((sum, center) => sum + center.y, 0) / centers.length,
  };

  let path = "";
  for (let index = 0; index < centers.length; index += 1) {
    const curr = centers[index];
    const prev = centers[(index - 1 + centers.length) % centers.length];
    const next = centers[(index + 1) % centers.length];
    const enterPts = intersections(prev, curr);
    const exitPts = intersections(curr, next);
    if (!enterPts || !exitPts) {
      throw new Error("cloud lobes do not meet");
    }
    const enter = farther(enterPts, origin);
    const exit = farther(exitPts, origin);
    const a0 = Math.atan2(enter.y - curr.y, enter.x - curr.x);
    const a1 = Math.atan2(exit.y - curr.y, exit.x - curr.x);
    let sweep = a1 - a0;
    while (sweep <= 0) sweep += Math.PI * 2;
    const large = sweep > Math.PI ? 1 : 0;
    if (!path) path = `M ${enter.x.toFixed(1)} ${enter.y.toFixed(1)} `;
    path += `A ${curr.r.toFixed(1)} ${curr.r.toFixed(1)} 0 ${large} 1 ${exit.x.toFixed(1)} ${exit.y.toFixed(1)} `;
  }
  return `${path}Z`;
}
