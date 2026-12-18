/**
 * The answering bubble: a scalloped rope web with a silk tail.
 * Listening keeps its own web. This shape is only for the answer.
 */

export const ANSWER_KNOTS = 12;
export const ROPE_CREAM = "#efe3c8";
export const ROPE_ORANGE = "#d9692a";

function superellipsePoint(cx, cy, rx, ry, angle) {
  const n = 3.6;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return {
    x: cx + rx * Math.sign(c) * Math.abs(c) ** (2 / n),
    y: cy + ry * Math.sign(s) * Math.abs(s) ** (2 / n),
  };
}

function knotsAround(cx, cy, rx, ry, count) {
  const knots = [];
  for (let index = 0; index < count; index += 1) {
    const angle = -Math.PI / 2 + (index * 2 * Math.PI) / count;
    knots.push(superellipsePoint(cx, cy, rx, ry, angle));
  }
  return knots;
}

/** Control point pulled toward the hub, so the span is concave. */
function inwardBend(start, end, hub, fraction) {
  const midX = (start.x + end.x) / 2;
  const midY = (start.y + end.y) / 2;
  const chord = Math.hypot(end.x - start.x, end.y - start.y) || 1;
  const vx = hub.x - midX;
  const vy = hub.y - midY;
  const length = Math.hypot(vx, vy) || 1;
  const pull = chord * fraction;
  return {
    x: midX + (vx / length) * pull,
    y: midY + (vy / length) * pull,
    midX,
    midY,
  };
}

function quad(start, end, bend) {
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} Q ${bend.x.toFixed(2)} ${bend.y.toFixed(2)} ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
}

function offsetPoint(start, end, point, offset) {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const length = Math.hypot(dx, dy) || 1;
  return {
    x: point.x + (-dy / length) * offset,
    y: point.y + (dx / length) * offset,
  };
}

function scallop(points, hub, fraction) {
  const first = points[0];
  let path = `M ${first.x.toFixed(2)} ${first.y.toFixed(2)}`;
  for (let index = 0; index < points.length; index += 1) {
    const start = points[index];
    const end = points[(index + 1) % points.length];
    const bend = inwardBend(start, end, hub, fraction);
    path += ` Q ${bend.x.toFixed(2)} ${bend.y.toFixed(2)} ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
  }
  return `${path} Z`;
}

const CREAM_FIBERS = [
  { offset: -4.5, color: "#b89a72", width: 3.2 },
  { offset: -1.6, color: "#e7d3b0", width: 5.5 },
  { offset: 0.4, color: "#efe3c8", width: 7 },
  { offset: 2.6, color: "#fff8ee", width: 2.2 },
  { offset: 4.2, color: "#f3e6cc", width: 1.1 },
];

const ORANGE_FIBERS = [
  { offset: -4.5, color: "#8a3c14", width: 3.2 },
  { offset: -1.6, color: "#c25620", width: 5.5 },
  { offset: 0.4, color: "#d9692a", width: 7 },
  { offset: 2.6, color: "#f4b183", width: 2.2 },
  { offset: 4.2, color: "#e8894e", width: 1.1 },
];

function ropeFibers(start, end, hub) {
  const bend = inwardBend(start, end, hub, 0.17);
  const orange = (start.orange === true);
  const palette = orange ? ORANGE_FIBERS : CREAM_FIBERS;
  return palette.map((fiber) => {
    const a = offsetPoint(start, end, start, fiber.offset);
    const b = offsetPoint(start, end, end, fiber.offset);
    const q = offsetPoint(start, end, bend, fiber.offset);
    return { d: quad(a, b, q), color: fiber.color, width: fiber.width };
  });
}

function mix(a, b, t) {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

/**
 * @returns {{
 *   fill: string,
 *   ropes: Array<{d: string, color: string, width: number}>,
 *   knots: Array<{x: number, y: number}>,
 *   spokes: Array<{x1: number, y1: number, x2: number, y2: number, dim: boolean}>,
 *   rings: Array<{d: string, dim: boolean}>,
 *   tail: string,
 *   hub: {x: number, y: number},
 * }}
 */
export function answerWeb(width, height) {
  const w = Math.max(320, width);
  const h = Math.max(400, height);
  const gap = 56;
  const cx = w / 2;
  const top = 14;
  const webH = Math.max(220, h - gap - top);
  const cy = top + webH / 2;
  const ry = webH / 2 - 12;
  const rx = Math.min(w / 2 - 16, ry * 1.42);
  const knots = knotsAround(cx, cy, rx, ry, ANSWER_KNOTS);
  const bottomIndex = knots.reduce((best, knot, index) => (knot.y > knots[best].y ? index : best), 0);
  knots[bottomIndex] = { x: cx, y: knots[bottomIndex].y + 4, tail: true };
  const hub = { x: cx, y: cy };
  const fill = scallop(knots, hub, 0.17);
  const ropes = knots.flatMap((start, index) => {
    const end = knots[(index + 1) % knots.length];
    return ropeFibers({ ...start, orange: index % 2 === 1 }, end, hub);
  });
  const spokes = [];
  for (const knot of knots) {
    const mid = mix(hub, knot, 0.46);
    spokes.push({ x1: hub.x, y1: hub.y, x2: mid.x, y2: mid.y, dim: true });
    spokes.push({ x1: mid.x, y1: mid.y, x2: knot.x, y2: knot.y, dim: false });
  }
  const rings = [];
  const levels = [0.18, 0.30, 0.44, 0.58, 0.74, 0.9];
  for (const level of levels) {
    const ringPoints = knots.map((knot) => mix(hub, knot, level));
    rings.push({
      d: scallop(ringPoints, hub, 0.11 + (1 - level) * 0.06),
      dim: level < 0.55,
      width: level < 0.55 ? 1.15 : 2.4,
    });
  }
  const bottom = knots[bottomIndex];
  const tip = bottom.y + 52;
  // An open silk curl beside the thread. A closed path reads as a loop.
  const outer = [
    `M ${(cx - 5).toFixed(2)} ${bottom.y.toFixed(2)}`,
    `C ${(cx - 7).toFixed(2)} ${(bottom.y + 14).toFixed(2)}, ${(cx + 12).toFixed(2)} ${(bottom.y + 24).toFixed(2)}, ${(cx + 16).toFixed(2)} ${(bottom.y + 38).toFixed(2)}`,
    `C ${(cx + 18).toFixed(2)} ${(bottom.y + 48).toFixed(2)}, ${(cx + 8).toFixed(2)} ${(tip).toFixed(2)}, ${(cx + 4).toFixed(2)} ${(bottom.y + 44).toFixed(2)}`,
  ].join(" ");
  const inner = [
    `M ${(cx + 3).toFixed(2)} ${(bottom.y + 2).toFixed(2)}`,
    `C ${(cx + 1).toFixed(2)} ${(bottom.y + 12).toFixed(2)}, ${(cx + 10).toFixed(2)} ${(bottom.y + 22).toFixed(2)}, ${(cx + 8).toFixed(2)} ${(bottom.y + 34).toFixed(2)}`,
  ].join(" ");
  const thread = `M ${cx.toFixed(2)} ${(bottom.y + 6).toFixed(2)} L ${cx.toFixed(2)} ${(h - 1).toFixed(2)}`;
  return { fill, ropes, knots, spokes, rings, tail: thread, tailStrands: [outer, inner], hub };
}
