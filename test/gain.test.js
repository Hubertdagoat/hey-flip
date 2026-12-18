import test from "node:test";
import assert from "node:assert/strict";
import { applyGain, createAutoGain, gainForLevel, sampleStats } from "../src/logic/gain.js";

test("quiet speech is raised and the peak never clips", () => {
  const quiet = new Float32Array(1000).fill(0.02);
  const { rms, peak } = sampleStats(quiet);
  const gain = gainForLevel(rms, peak);
  assert.ok(gain > 2);
  const boosted = applyGain(quiet, gain);
  const after = sampleStats(boosted);
  assert.ok(after.rms > rms * 2);
  assert.ok(after.peak <= 0.95);
});

test("silence and a hot signal stay inside the ceiling", () => {
  assert.equal(gainForLevel(0.001, 0.004), 1);
  const hot = new Float32Array([0.99, -0.99, 0.5]);
  const gain = gainForLevel(sampleStats(hot).rms, sampleStats(hot).peak);
  const limited = applyGain(hot, gain);
  for (const value of limited) assert.ok(Math.abs(value) <= 0.95);
  const control = createAutoGain();
  const passed = control.apply(new Float32Array(200).fill(0.002));
  assert.ok(Math.abs(passed[0] - 0.002) < 1e-6);
});
