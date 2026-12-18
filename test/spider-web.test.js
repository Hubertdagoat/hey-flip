import test from "node:test";
import assert from "node:assert/strict";
import { spiderWeb, WEB_RINGS, WEB_SPOKES } from "../src/logic/spider-web.js";

test("the listening web is scalloped rings between spokes, not circles", () => {
  const web = spiderWeb({ cx: 0, cy: 0, radius: 100, spokes: WEB_SPOKES, rings: WEB_RINGS, sag: 0.1 });
  assert.equal(web.lines.length, 18);
  assert.equal(web.rings.length, 14);
  assert.equal(web.rings.some((path) => path.includes("C") || path.includes("A")), false);
  const numbers = web.rings[3].match(/-?\d+\.?\d*/g).map(Number);
  const x0 = numbers[0];
  const y0 = numbers[1];
  const qx = numbers[2];
  const qy = numbers[3];
  const x1 = numbers[4];
  const y1 = numbers[5];
  const chord = Math.hypot((x0 + x1) / 2, (y0 + y1) / 2);
  const control = Math.hypot(qx, qy);
  assert.ok(control < chord);
  assert.match(web.rings[0], /Q /);
});
