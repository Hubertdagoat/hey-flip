import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ANSWER_KNOTS, answerWeb } from "../src/logic/answer-web.js";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

test("the answer web is a rope frame with knots and a tail, and no extra spiders", () => {
  const frame = answerWeb(460, 280);
  assert.equal(frame.knots.length, ANSWER_KNOTS);
  assert.match(frame.fill, /^M /);
  assert.match(frame.tail, /^M /);
  assert.equal(frame.tailStrands.length, 2);
  for (const rope of frame.ropes) {
    const nums = rope.d.match(/-?\d+\.?\d*/g).map(Number);
    const [x, y, qx, qy, ex, ey] = nums;
    const mid = Math.hypot((x + ex) / 2 - frame.hub.x, (y + ey) / 2 - frame.hub.y);
    const bend = Math.hypot(qx - frame.hub.x, qy - frame.hub.y);
    assert.ok(bend < mid - 2, rope.d);
  }
  assert.equal(frame.ropes.some((rope) => rope.d.includes("7 11")), false);
  assert.ok(frame.rings.some((ring) => ring.dim));
  assert.ok(frame.rings.some((ring) => !ring.dim));
  const source = readFileSync(path.join(root, "src/logic/answer-web.js"), "utf8");
  assert.equal(/baby|sparkle/i.test(source), false);
  const html = readFileSync(path.join(root, "src/renderer/character/index.html"), "utf8");
  const css = readFileSync(path.join(root, "src/renderer/character/character.css"), "utf8");
  assert.match(html, /Fredoka-Bold\.ttf/);
  assert.match(css, /Fredoka/);
  assert.match(html, /class="listen-web"/);
  assert.equal(existsSync(path.join(root, "assets/fonts/Fredoka-Bold.ttf")), true);
  assert.equal(existsSync(path.join(root, "assets/fonts/OFL.txt")), true);
});
