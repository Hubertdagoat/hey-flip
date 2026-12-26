import test from "node:test";
import assert from "node:assert/strict";
import { routeQuestion } from "../src/logic/ask-route.js";

test("screen questions stay on the fast path", () => {
  const samples = [
    "what does this error say",
    "what color is the button",
    "summarize this window",
    "read the text on screen",
    "what is on monitor 2",
    "what time is it",
    "explain this diagram",
  ];
  for (const sample of samples) {
    const routed = routeQuestion(sample);
    assert.equal(routed.tier, "fast", sample);
    assert.equal(routed.reason, "screen", sample);
  }
});

test("web, person, identify, and X questions take the hard path", () => {
  const samples = [
    ["what's the weather today", "fresh"],
    ["what is the stock price", "price"],
    ["is punch the monkey dead", "person"],
    ["what tv show is this and what episode", "identify"],
    ["can you tell me a little bit about this Dave Portnoy situation", "story"],
    ["search twitter for this", "explicit-search"],
    ["check X for this", "x"],
  ];
  for (const [sample, reason] of samples) {
    const routed = routeQuestion(sample);
    assert.equal(routed.tier, "hard", sample);
    assert.equal(routed.reason, reason, sample);
  }
});

test("deep reasoning questions take the hard path without a network call", () => {
  const routed = routeQuestion("analyze this code step by step");
  assert.equal(routed.tier, "hard");
  assert.equal(routed.reason, "deep");
  assert.equal(routeQuestion("").tier, "fast");
  assert.equal(routeQuestion("").reason, "empty");
});

test("a follow-up stays hard when the earlier question needed search", () => {
  const routed = routeQuestion("what color is the button", {
    prior: [{ question: "what's the weather today" }],
  });
  assert.equal(routed.tier, "hard");
  assert.equal(routed.reason, "follow-up");
});
