import test from "node:test";
import assert from "node:assert/strict";
import { isPromptCanceled } from "../src/logic/prompt-cancel.js";

test("never mind cancels the prompt", () => {
  assert.equal(isPromptCanceled("never mind"), true);
  assert.equal(isPromptCanceled("nevermind"), true);
  assert.equal(isPromptCanceled("Never mind."), true);
  assert.equal(isPromptCanceled("hey flip never mind"), true);
  assert.equal(isPromptCanceled("hey flip hard never mind"), true);
  assert.equal(isPromptCanceled("Hey Flip fast, never mind"), true);
  assert.equal(isPromptCanceled("what's the weather never mind"), true);
  assert.equal(isPromptCanceled("what time is it nevermind"), true);
  assert.equal(isPromptCanceled("never mind flip"), true);
});

test("never mind followed by a real question is still asked", () => {
  assert.equal(isPromptCanceled("never mind what time is it"), false);
  assert.equal(isPromptCanceled("nevermind what is on the screen"), false);
  assert.equal(isPromptCanceled("I never mind the extra cost, what is the total"), false);
  assert.equal(isPromptCanceled("what is on monitor 2"), false);
  assert.equal(isPromptCanceled("hey flip hard what's this error"), false);
});
