import test from "node:test";
import assert from "node:assert/strict";
import { createVad, rms } from "../src/logic/vad.js";

test("rms of a known signal", () => {
  assert.equal(rms(new Float32Array([0, 0, 0])), 0);
  assert.ok(Math.abs(rms(new Float32Array([0.5, -0.5])) - 0.5) < 1e-9);
});

test("silence and short blips do not end the question", () => {
  const vad = createVad({ silenceMs: 1000, threshold: 0.02, minSpeechMs: 200 });
  assert.equal(vad.push({ rms: 0.001, dtMs: 5000 }), "wait");
  assert.equal(vad.push({ rms: 0.05, dtMs: 80 }), "wait");
  assert.equal(vad.push({ rms: 0.001, dtMs: 2000 }), "wait");
});

test("about one second of silence after speech ends the question", () => {
  const vad = createVad({ silenceMs: 1000, threshold: 0.02, minSpeechMs: 200 });
  assert.equal(vad.push({ rms: 0.08, dtMs: 200 }), "wait");
  assert.equal(vad.push({ rms: 0.001, dtMs: 999 }), "listen");
  assert.equal(vad.push({ rms: 0.001, dtMs: 1 }), "endpoint");
});

test("quiet hey flip is heard and fan noise is not", () => {
  const vad = createVad({ silenceMs: 600, threshold: 0.012, minSpeechMs: 150 });
  assert.equal(vad.push({ rms: 0.004, dtMs: 3000 }), "wait");
  assert.equal(vad.push({ rms: 0.02, dtMs: 150 }), "wait");
  assert.equal(vad.push({ rms: 0.02, dtMs: 40 }), "listen");
  assert.equal(vad.push({ rms: 0.004, dtMs: 600 }), "endpoint");
});

test("speech during the pause resets the silence timer", () => {
  const vad = createVad({ silenceMs: 1000, threshold: 0.02, minSpeechMs: 200 });
  vad.push({ rms: 0.08, dtMs: 250 });
  assert.equal(vad.push({ rms: 0.001, dtMs: 800 }), "listen");
  assert.equal(vad.push({ rms: 0.08, dtMs: 40 }), "listen");
  assert.equal(vad.push({ rms: 0.001, dtMs: 800 }), "listen");
  assert.equal(vad.push({ rms: 0.001, dtMs: 200 }), "endpoint");
});
