import test from "node:test";
import assert from "node:assert/strict";
import { createClickGate } from "../src/logic/clicks.js";
import { createModelPick, exclusiveMenus, resolveAskModel, FAST_MODEL, HARD_MODEL } from "../src/logic/model-pick.js";

function fakeClock() {
  const timers = [];
  return {
    timers,
    schedule(fn, ms) {
      const id = { fn, ms, cancelled: false };
      timers.push(id);
      return id;
    },
    cancel(id) {
      id.cancelled = true;
    },
  };
}

test("a single click can open Fast/Hard and a double click does not", () => {
  const clock = fakeClock();
  const opened = [];
  const gate = createClickGate({
    doubleMs: 300,
    schedule: clock.schedule,
    cancelSchedule: clock.cancel,
    onSingle: () => opened.push("models"),
    onDouble: () => opened.push("actions"),
  });
  gate.pointerUp({ at: 0, dragged: false });
  clock.timers[0].fn();
  assert.deepEqual(opened, ["models"]);

  const again = [];
  const menus = [];
  const other = createClickGate({
    doubleMs: 300,
    schedule: clock.schedule,
    cancelSchedule: clock.cancel,
    onSingle: () => again.push("single"),
    onDouble: () => {
      again.push("double");
      menus.push(exclusiveMenus("actions"));
    },
  });
  other.pointerUp({ at: 1000, dragged: false });
  assert.equal(other.pointerUp({ at: 1100, dragged: false }), "double");
  clock.timers.at(-1).fn();
  assert.deepEqual(again, ["double"]);
  assert.deepEqual(menus[0], { actions: true, models: false });
  assert.deepEqual(exclusiveMenus("models"), { actions: false, models: true });
});

test("Fast is chosen after 3 seconds unless Hard is picked or the menu is cancelled", () => {
  const clock = fakeClock();
  const chosen = [];
  const pick = createModelPick({
    ms: 3000,
    schedule: clock.schedule,
    cancelSchedule: clock.cancel,
    onFast: () => chosen.push("fast"),
    onHard: () => chosen.push("hard"),
  });
  pick.open();
  assert.equal(clock.timers[0].ms, 3000);
  clock.timers[0].fn();
  assert.deepEqual(chosen, ["fast"]);

  const picked = [];
  const manual = createModelPick({
    ms: 3000,
    schedule: clock.schedule,
    cancelSchedule: clock.cancel,
    onFast: () => picked.push("fast"),
    onHard: () => picked.push("hard"),
  });
  manual.open();
  const timer = clock.timers.at(-1);
  assert.equal(manual.choose("hard"), true);
  assert.equal(timer.cancelled, true);
  timer.fn();
  assert.deepEqual(picked, ["hard"]);

  const cancelled = [];
  const abandoned = createModelPick({
    ms: 3000,
    schedule: clock.schedule,
    cancelSchedule: clock.cancel,
    onFast: () => cancelled.push("fast"),
    onHard: () => cancelled.push("hard"),
  });
  abandoned.open();
  const pending = clock.timers.at(-1);
  assert.equal(abandoned.cancel(), true);
  pending.fn();
  assert.deepEqual(cancelled, []);
});

test("Fast and Hard resolve to the settings model ids", () => {
  const settings = { model: "claude-sonnet-5-5", models: { fast: FAST_MODEL, hard: HARD_MODEL } };
  assert.equal(resolveAskModel(settings, "fast"), "claude-haiku-5-5");
  assert.equal(resolveAskModel(settings, "hard"), "claude-sonnet-5-5");
});
