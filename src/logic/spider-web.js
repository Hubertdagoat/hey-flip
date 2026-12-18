/**
 * An orb-weaver web. Capture rings are chords between spokes that bow
 * inward, so the outline is scalloped instead of a stack of circles.
 */

export const WEB_SPOKES = 18;
export const WEB_RINGS = 14;
export const WEB_SAG = 0.1;

function point(cx, cy, radius, angle) {
  return [cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius];
}

export function spiderWeb({
  cx = 100,
  cy = 100,
  radius = 96,
  spokes = WEB_SPOKES,
  rings = WEB_RINGS,
  sag = WEB_SAG,
} = {}) {
  const lines = [];
  for (let index = 0; index < spokes; index += 1) {
    const angle = -Math.PI / 2 + (index * 2 * Math.PI) / spokes;
    const [x2, y2] = point(cx, cy, radius, angle);
    lines.push({ x1: cx, y1: cy, x2, y2 });
  }
  const ringPaths = [];
  for (let ring = 1; ring <= rings; ring += 1) {
    const ringRadius = (radius * ring) / rings;
    let path = "";
    for (let index = 0; index < spokes; index += 1) {
      const start = -Math.PI / 2 + (index * 2 * Math.PI) / spokes;
      const end = start + (2 * Math.PI) / spokes;
      const [x0, y0] = point(cx, cy, ringRadius, start);
      const [x1, y1] = point(cx, cy, ringRadius, end);
      const midX = (x0 + x1) / 2;
      const midY = (y0 + y1) / 2;
      const length = Math.hypot(midX - cx, midY - cy) || 1;
      const pull = sag * ringRadius;
      const qx = midX - ((midX - cx) / length) * pull;
      const qy = midY - ((midY - cy) / length) * pull;
      path += index === 0
        ? `M ${x0.toFixed(2)} ${y0.toFixed(2)} `
        : "";
      path += `Q ${qx.toFixed(2)} ${qy.toFixed(2)} ${x1.toFixed(2)} ${y1.toFixed(2)} `;
    }
    ringPaths.push(`${path}Z`);
  }
  return { lines, rings: ringPaths };
}
