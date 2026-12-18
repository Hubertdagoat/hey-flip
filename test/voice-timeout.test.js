import test from "node:test";
import assert from "node:assert/strict";
import { kokoroTimeoutMs, voiceTimeoutMs } from "../src/logic/voice-timeout.js";

test("speech timeout grows with the answer", () => {
  assert.equal(voiceTimeoutMs(""), 10000);
  assert.equal(voiceTimeoutMs("hi"), 10000 + 180);
  const answer = "a".repeat(419);
  assert.equal(voiceTimeoutMs(answer), 10000 + 419 * 90);
  assert.ok(voiceTimeoutMs(answer) > 25000);
});

test("Kokoro's limit grows with the answer and stays past the Windows limit", () => {
  const answer = "a".repeat(419);
  assert.equal(kokoroTimeoutMs(""), 30000);
  assert.equal(kokoroTimeoutMs(answer), 30000 + 419 * 400);
  assert.ok(kokoroTimeoutMs(answer) > voiceTimeoutMs(answer));
  assert.ok(kokoroTimeoutMs(answer) > 120000);
});
