import test from "node:test";
import assert from "node:assert/strict";
import {
  captureTargetsRespectingHidden,
  centerOnDisplay,
  layoutMonitors,
  numberDisplays,
  toggleMonitorVisibility,
  visibleMonitors,
} from "../src/logic/monitor-choices.js";
import { parseMonitorReferences } from "../src/logic/monitor-parse.js";
import { resolveTargets, sortDisplays } from "../src/logic/monitors.js";

function display(id, x, y, width, height, primary = false) {
  return { id, primary, bounds: { x, y, width, height } };
}

test("layout keeps one, two, and three monitors in their real arrangement", () => {
  const one = layoutMonitors(
    [display("a", 0, 0, 100, 50)],
    { width: 200, height: 100, pad: 0, minCard: 1 },
  );
  assert.equal(one.length, 1);
  assert.equal(one[0].width, 200);
  assert.equal(one[0].height, 100);
  assert.equal(one[0].x, 0);
  assert.equal(one[0].y, 0);

  const two = layoutMonitors(
    [display("left", -100, 0, 100, 50), display("right", 0, 0, 100, 100)],
    { width: 200, height: 100, pad: 0, minCard: 1 },
  );
  assert.deepEqual(two.map((item) => [item.id, item.x, item.y, item.width, item.height]), [
    ["left", 0, 0, 100, 50],
    ["right", 100, 0, 100, 100],
  ]);

  const three = layoutMonitors(
    [
      display("wide", 0, 0, 200, 100),
      display("tall", 200, 0, 80, 160),
      display("low", -120, 80, 120, 80),
    ],
    { width: 400, height: 200, pad: 0, minCard: 1 },
  );
  assert.equal(three.length, 3);
  assert.ok(three.find((item) => item.id === "low").x < three.find((item) => item.id === "wide").x);
  assert.ok(three.find((item) => item.id === "tall").x > three.find((item) => item.id === "wide").x);
  assert.ok(three.find((item) => item.id === "tall").height > three.find((item) => item.id === "tall").width);
  const maxRight = Math.max(...three.map((item) => item.x + item.width));
  const maxBottom = Math.max(...three.map((item) => item.y + item.height));
  assert.ok(maxRight <= 400.01);
  assert.ok(maxBottom <= 200.01);

  const spot = centerOnDisplay({ x: 100, y: 40, width: 1000, height: 500 }, 280, 220);
  assert.deepEqual(spot, { x: 460, y: 180, width: 280, height: 220 });
});

test("a hidden monitor is not captured, and the last visible one stays on", () => {
  const numbered = [
    { number: 1, display: display("10", 0, 0, 100, 100, true) },
    { number: 2, display: display("20", 100, 0, 100, 100) },
    { number: 3, display: display("30", 200, 0, 80, 160) },
  ];
  const spoken = numberDisplays(numbered, ["20"]);
  assert.deepEqual(spoken.map((item) => item.number), [1, null, 2]);
  assert.equal(spoken[2].display.id, "30");
  assert.deepEqual(visibleMonitors(numbered, ["20"]).map((item) => [item.display.id, item.number]), [["10", 1], ["30", 2]]);
  const restored = numberDisplays(numbered, []);
  assert.deepEqual(restored.map((item) => item.number), [1, 2, 3]);
  const named = captureTargetsRespectingHidden({
    targets: [numbered[1]],
    numbered,
    hiddenIds: ["20"],
  });
  assert.equal(named.redirected, true);
  assert.equal(named.to, 1);
  assert.deepEqual(named.targets.map((item) => item.number), [1]);

  const mouse = captureTargetsRespectingHidden({
    targets: [numbered[2]],
    numbered,
    hiddenIds: ["30"],
  });
  assert.equal(mouse.targets[0].number, 1);

  let hidden = [];
  const first = toggleMonitorVisibility(numbered.map((item) => item.display), hidden, "20");
  assert.equal(first.blocked, false);
  assert.deepEqual(first.hiddenIds, ["20"]);
  const second = toggleMonitorVisibility(numbered.map((item) => item.display), first.hiddenIds, "30");
  assert.deepEqual(second.hiddenIds.sort(), ["20", "30"]);
  const last = toggleMonitorVisibility(numbered.map((item) => item.display), second.hiddenIds, "10");
  assert.equal(last.blocked, true);
  assert.deepEqual(last.hiddenIds.sort(), ["20", "30"]);
  const back = toggleMonitorVisibility(numbered.map((item) => item.display), second.hiddenIds, "20");
  assert.equal(back.visible, true);
  assert.deepEqual(back.hiddenIds, ["30"]);

  const displays = sortDisplays([
    display("30", 200, 0, 80, 160),
    display("10", 0, 0, 100, 100, true),
    display("20", 100, 0, 100, 100),
  ]);
  const visible = visibleMonitors(displays, ["20"]);
  const parsed = parseMonitorReferences("look on monitor 2", visible.length);
  const targets = resolveTargets(parsed, visible, null, 1);
  assert.equal(targets[0].display.id, "30");
  assert.equal(targets[0].number, 2);
  const unhidden = visibleMonitors(displays, []);
  assert.deepEqual(unhidden.map((item) => item.number), [1, 2, 3]);
  assert.equal(unhidden[2].display.id, "30");
});
