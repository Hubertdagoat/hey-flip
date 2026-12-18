import test from "node:test";
import assert from "node:assert/strict";
import { canCopyAnswer, copyAnswerAction, COPY_CONFIRM_MS } from "../src/logic/copy-answer.js";

test("copy takes the answer text and leaves the bubble open", () => {
  assert.equal(canCopyAnswer("talking", "The port is 3000."), true);
  assert.equal(canCopyAnswer("idle", "The port is 3000."), true);
  assert.equal(canCopyAnswer("listening", "Listening…"), false);
  assert.equal(canCopyAnswer("thinking", "Thinking…"), false);
  assert.equal(canCopyAnswer("thinking", "Thinking hard…"), false);
  assert.equal(canCopyAnswer("thinking", "Thinking fast…"), false);
  assert.equal(canCopyAnswer("idle", "Heard: what port?"), true);

  const action = copyAnswerAction("The port is 3000.");
  assert.equal(action.text, "The port is 3000.");
  assert.equal(action.text.includes("Heard:"), false);
  assert.equal(action.closeBubble, false);
  assert.equal(action.resetAutoHide, false);
  assert.equal(action.confirmMs, COPY_CONFIRM_MS);
  assert.equal(COPY_CONFIRM_MS, 1500);
});
