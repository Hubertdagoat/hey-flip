import test from "node:test";
import assert from "node:assert/strict";
import { parseMonitorReferences, fallbackNote } from "../src/logic/monitor-parse.js";

const three = 3;

test("monitor one and monitor 2", () => {
  assert.deepEqual(parseMonitorReferences("what's on monitor one", three), {
    mode: "listed",
    monitors: [1],
    ignored: [],
  });
  assert.deepEqual(parseMonitorReferences("check monitor 2", three).monitors, [2]);
  assert.deepEqual(parseMonitorReferences("look at monitors 1 and 2", three).monitors, [1, 2]);
  assert.deepEqual(parseMonitorReferences("monitors 1, 2, and 3", three).monitors, [1, 2, 3]);
  assert.deepEqual(parseMonitorReferences("screens 1 & 2", three).monitors, [1, 2]);
});

test("all monitors versus all three", () => {
  const all = parseMonitorReferences("show me all monitors", 4);
  assert.equal(all.mode, "all");
  assert.deepEqual(all.monitors, [1, 2, 3, 4]);

  const threeOnly = parseMonitorReferences("check all three", 4);
  assert.equal(threeOnly.mode, "listed");
  assert.deepEqual(threeOnly.monitors, [1, 2, 3]);

  assert.equal(parseMonitorReferences("all three monitors", 3).mode, "listed");
  assert.deepEqual(parseMonitorReferences("every screen", 2).monitors, [1, 2]);
  assert.equal(parseMonitorReferences("both monitors please", 3).mode, "all");
});

test("ordinals, sides, and words that are not a monitor number", () => {
  assert.deepEqual(parseMonitorReferences("the second monitor", three).monitors, [2]);
  assert.deepEqual(parseMonitorReferences("on the 2nd screen", three).monitors, [2]);
  assert.deepEqual(parseMonitorReferences("the left monitor", three).monitors, [1]);
  assert.deepEqual(parseMonitorReferences("the right display", three).monitors, [3]);
  assert.deepEqual(parseMonitorReferences("the middle monitor", three).monitors, [2]);
  assert.equal(parseMonitorReferences("I have one monitor at home", three).mode, "unspecified");
  assert.equal(parseMonitorReferences("what does this error say", three).mode, "unspecified");
  assert.equal(parseMonitorReferences("check 2 monitors", three).mode, "unspecified");
});

test("monitor, screen, and display phrases, and sentences that do not name one", () => {
  for (const [word, number] of [
    ["one", 1], ["two", 2], ["three", 3], ["four", 4], ["five", 5],
    ["six", 6], ["seven", 7], ["eight", 8], ["nine", 9],
  ]) {
    assert.deepEqual(parseMonitorReferences(`monitor ${word}`, 9).monitors, [number], word);
  }
  assert.deepEqual(parseMonitorReferences("monitor three", three).monitors, [3]);
  assert.deepEqual(parseMonitorReferences("on screen 2", three).monitors, [2]);
  assert.deepEqual(parseMonitorReferences("display one", three).monitors, [1]);
  assert.deepEqual(parseMonitorReferences("the second monitor", three).monitors, [2]);
  assert.deepEqual(parseMonitorReferences("third screen", three).monitors, [3]);
  assert.equal(parseMonitorReferences("I have three monitors", three).mode, "unspecified");
  assert.equal(parseMonitorReferences("the monitor is broken", three).mode, "unspecified");
  assert.deepEqual(parseMonitorReferences("I have three monitors", three).monitors, []);
});

test("a monitor number that is not connected falls back", () => {
  const parsed = parseMonitorReferences("look at monitor 9", three);
  assert.equal(parsed.mode, "unspecified");
  assert.deepEqual(parsed.ignored, [9]);
  assert.match(fallbackNote(parsed), /no monitor 9/);

  const partial = parseMonitorReferences("monitors 1 and 9", three);
  assert.deepEqual(partial.monitors, [1]);
  assert.deepEqual(partial.ignored, [9]);
  assert.match(fallbackNote(partial), /skipped/);
  assert.equal(fallbackNote(parseMonitorReferences("monitor 1", three)), "");
});
