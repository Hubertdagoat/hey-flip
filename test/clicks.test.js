import test from "node:test";
import assert from "node:assert/strict";
import { createClickGate } from "../src/logic/clicks.js";

function harness() {
  const timers = [];
  const events = [];
  const gate = createClickGate({
    doubleMs: 300,
    schedule: (fn, ms) => {
      const id = { fn, ms, cancelled: false };
      timers.push(id);
      return id;
    },
    cancelSchedule: (id) => {
      id.cancelled = true;
    },
    onSingle: () => events.push("single"),
    onDouble: () => events.push("double"),
  });
  return { gate, timers, events };
}

test("a single click fires only after 300ms", () => {
  const { gate, timers, events } = harness();
  assert.equal(gate.pointerUp({ at: 1000, dragged: false }), "pending");
  assert.deepEqual(events, []);
  assert.equal(timers[0].ms, 300);
  timers[0].fn();
  assert.deepEqual(events, ["single"]);
});

test("two clicks within 300ms are a double and the single does not fire", () => {
  const { gate, timers, events } = harness();
  gate.pointerUp({ at: 1000, dragged: false });
  assert.equal(gate.pointerUp({ at: 1200, dragged: false }), "double");
  assert.equal(timers[0].cancelled, true);
  timers[0].fn();
  assert.deepEqual(events, ["double"]);
});

test("a click just after 300ms is a new single, not a double", () => {
  const { gate, events } = harness();
  gate.pointerUp({ at: 1000, dragged: false });
  assert.equal(gate.pointerUp({ at: 1301, dragged: false }), "pending");
  assert.deepEqual(events, []);
});

test("a drag never counts as a click and cancels a pending single", () => {
  const { gate, timers, events } = harness();
  gate.pointerUp({ at: 1000, dragged: false });
  assert.equal(gate.pointerUp({ at: 1100, dragged: true }), "drag");
  assert.equal(timers[0].cancelled, true);
  timers[0].fn();
  assert.deepEqual(events, []);
});
