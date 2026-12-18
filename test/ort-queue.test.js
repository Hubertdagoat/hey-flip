import test from "node:test";
import assert from "node:assert/strict";
import { createOrtQueue, ortStartupSteps, runInOrder } from "../src/logic/ort-queue.js";

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

test("Kokoro load and warmup finish before Whisper, and nothing overlaps", async () => {
  const queue = createOrtQueue();
  let active = 0;
  let max = 0;
  const order = [];
  const touch = async (label) => {
    active += 1;
    if (active > max) max = active;
    order.push(label);
    await delay(8);
    active -= 1;
  };
  const startup = runInOrder(queue, ortStartupSteps(true).map((label) => ({
    label,
    run: () => touch(label),
  })));
  const during = queue.run("whisper-transcribe", () => touch("whisper-transcribe"));
  await Promise.all([startup, during]);
  assert.equal(max, 1);
  assert.equal(queue.maxRunning, 1);
  assert.deepEqual(order, [
    "kokoro-load",
    "kokoro-warmup",
    "whisper-load",
    "whisper-warmup",
    "whisper-transcribe",
  ]);
});

test("a Kokoro sentence and a Whisper transcription cannot run together", async () => {
  const queue = createOrtQueue();
  let active = 0;
  let max = 0;
  const run = (label) => queue.run(label, async () => {
    active += 1;
    if (active > max) max = active;
    await delay(6);
    assert.equal(active, 1);
    active -= 1;
  });
  await Promise.all([
    run("kokoro-generate"),
    run("whisper-transcribe"),
    run("kokoro-generate"),
  ]);
  assert.equal(max, 1);
  assert.equal(queue.maxRunning, 1);
  assert.deepEqual(queue.labels, ["kokoro-generate", "whisper-transcribe", "kokoro-generate"]);
});

test("Kokoro speech runs before a Whisper warmup that is still waiting", async () => {
  const queue = createOrtQueue();
  const order = [];
  let release;
  const hold = new Promise((resolve) => {
    release = resolve;
  });
  const gate = queue.run("whisper-load", async () => {
    order.push("whisper-load");
    await hold;
  }, { priority: 1 });
  const warmup = queue.run("whisper-warmup", async () => {
    order.push("whisper-warmup");
  }, { priority: 0 });
  const voice = queue.run("kokoro-generate", async () => {
    order.push("kokoro-generate");
  }, { priority: 10 });
  release();
  await Promise.all([gate, warmup, voice]);
  assert.deepEqual(order, ["whisper-load", "kokoro-generate", "whisper-warmup"]);
});
