import test from "node:test";
import assert from "node:assert/strict";
import { transcriptProblems } from "../src/logic/transcript.js";

test("a stuck repeating transcript is rejected", () => {
  const stuck = ["On", ...Array(12).fill("bättre"), "Gibson"].join(" ");
  const problem = transcriptProblems(stuck);
  assert.equal(problem.junk, true);
  assert.ok(problem.reasons.includes("repeat"));
  const five = Array(5).fill("bättre").join(" ");
  assert.equal(transcriptProblems(five).reasons.includes("repeat"), false);
});

test("a mostly non-Latin transcript is rejected and English is kept", () => {
  const script = transcriptProblems("这是一个很好的交易请看屏幕上的价格");
  assert.equal(script.junk, true);
  assert.ok(script.reasons.includes("script"));
  const english = transcriptProblems("Is this a good deal on the monitor?");
  assert.equal(english.junk, false);
  assert.ok(english.compressionRatio <= 2.4);
});

test("text that compresses tighter than 2.4 is rejected", () => {
  const repetitive = "a b c d ".repeat(80).trim();
  const problem = transcriptProblems(repetitive);
  assert.equal(problem.junk, true);
  assert.ok(problem.compressionRatio > 2.4);
  assert.ok(problem.reasons.includes("compression"));
});
