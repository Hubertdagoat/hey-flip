import test from "node:test";
import assert from "node:assert/strict";
import { FLIP_PAGE } from "../src/logic/monitors.js";
import {
  dragPinWrites,
  pinAction,
  TOPMOST_CHECK_MS,
  TOPMOST_LEVEL,
  acceptViewport,
  falseDpiSize,
  frameDrift,
  frameLog,
  topmostAllowsToggle,
  topmostLog,
  topmostPlan,
} from "../src/logic/topmost.js";

test("the five second check does nothing when Flip is already on top", () => {
  const plan = topmostPlan({ reported: true, force: false });
  assert.deepEqual(plan.steps, []);
  assert.equal(plan.restore, false);
  assert.equal(TOPMOST_CHECK_MS, 5000);
  assert.equal(TOPMOST_LEVEL, "floating");
});

test("a lost flag is set back to floating and logged", () => {
  const interval = topmostPlan({ reported: false, force: false });
  assert.deepEqual(interval.steps, [{ on: true, level: "floating" }]);
  assert.equal(interval.restore, true);
  const shown = topmostPlan({ reported: false, force: true });
  assert.deepEqual(shown.steps, [{ on: true, level: "floating" }]);
  assert.equal(shown.restore, true);
  assert.equal(topmostLog("blur"), "Window: topmost restored (blur).");
  assert.equal(shown.steps.some((step) => step.level === "screen-saver"), false);
});

test("show and display changes do not toggle the flag when it is already on", () => {
  for (const reason of ["ready-to-show", "show", "display-added", "display-metrics-changed"]) {
    assert.equal(topmostAllowsToggle(reason), true, reason);
    const plan = topmostPlan({ reported: true, force: true });
    assert.deepEqual(plan.steps, [], reason);
  }
  for (const reason of ["blur", "bubble", "bounds", "size", "check"]) {
    assert.equal(topmostAllowsToggle(reason), false, reason);
    const quiet = topmostPlan({ reported: true, force: topmostAllowsToggle(reason) });
    assert.deepEqual(quiet.steps, [], reason);
  }
  assert.equal(topmostAllowsToggle("show", { capturing: true }), false);
  const lost = topmostPlan({ reported: false, force: false });
  assert.deepEqual(lost.steps, [{ on: true, level: "floating" }]);
});

test("a one-frame DPI size is not written back, and zoom drift is pinned", () => {
  const page = FLIP_PAGE;
  assert.equal(falseDpiSize({ width: 703, height: 881 }, page, 1.25), true);
  assert.equal(falseDpiSize({ width: page.width, height: page.height }, page, 1.25), false);
  const echo = frameDrift({ width: 703, height: 881, zoom: 1, page, dpr: 1.25 });
  assert.equal(echo.echo, true);
  assert.equal(echo.pin, false);
  const zoomed = frameDrift({ width: page.width, height: page.height, zoom: 1.25, page, dpr: 1.25 });
  assert.equal(zoomed.zoomOff, true);
  assert.equal(zoomed.pin, true);
  const shrunk = frameDrift({ width: 449, height: 564, zoom: 1, page, dpr: 1 });
  assert.equal(shrunk.widthOff, true);
  assert.equal(shrunk.pin, true);
  const view = acceptViewport({ width: 449, height: 564, dpr: 1.25 }, page);
  assert.equal(view.accept, false);
  assert.equal(acceptViewport({ width: page.width, height: page.height, dpr: 1.25 }, page).accept, true);
  assert.match(frameLog({
    reason: "blur",
    x: 2281,
    y: 400,
    width: page.width,
    height: page.height,
    zoom: 1,
    focused: false,
    dpr: 1.25,
  }), /Window: frame blur x=2281 y=400 w=562 h=705 zoom=1.00 focus=no dpr=1.25/);
});

test("the renderer viewport payload matches, and DIP rounding is not a resize", () => {
  const page = FLIP_PAGE;
  const reported = acceptViewport({ reason: "resize", width: 564, height: 706, dpr: 1.25 }, page);
  assert.equal(reported.valid, true);
  assert.equal(reported.accept, true);
  assert.equal(reported.width, 564);
  assert.equal(reported.height, 706);
  assert.equal(reported.dpr, 1.25);
  const rounded = frameDrift({ width: 564, height: 706, zoom: 1, page, dpr: 1.25 });
  assert.equal(rounded.pin, false);
  const missing = acceptViewport({ width: NaN, height: undefined, dpr: 1.25 }, page);
  assert.equal(missing.valid, false);
  assert.equal(missing.accept, true);
  assert.equal(missing.width, null);
});

test("a drag of 565x709 frames does not call setBounds", () => {
  const page = FLIP_PAGE;
  const frames = [1867, 1885, 1945, 1991].map((x) => ({
    x,
    y: -10,
    width: 565,
    height: 709,
    dpr: 1.25,
    dragging: true,
  }));
  assert.deepEqual(dragPinWrites(frames, page), []);
  assert.equal(pinAction({
    reason: "resize",
    width: 565,
    height: 709,
    page,
    dpr: 1.25,
    dragging: true,
    moved: true,
  }).bounds, false);
  assert.equal(pinAction({
    reason: "resize",
    width: 451,
    height: 565,
    page,
    dpr: 1,
    dragging: false,
    moved: false,
  }).bounds, true);
  assert.equal(acceptViewport({ width: 565, height: 709, dpr: 1.25 }, page).accept, true);
});
