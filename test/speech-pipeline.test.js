import test from "node:test";
import assert from "node:assert/strict";
import {
  realtimeFactor,
  runSpeechPipeline,
  SPEECH_LOOKAHEAD,
  stopControlVisible,
  userStopRequest,
  VOICE_STOPPED_LOG,
} from "../src/logic/speech-pipeline.js";

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

test("the next two sentences are queued before the first one finishes playing", async () => {
  const started = [];
  const atPlay = {};
  let releasePlay;
  const playing = new Promise((resolve) => {
    releasePlay = resolve;
  });
  const result = await runSpeechPipeline({
    sentences: ["a", "b", "c", "d"],
    startedAt: Date.now() - 12,
    synthesize: async (text) => {
      started.push(text);
      await delay(4);
      return text;
    },
    play: (audio) => {
      atPlay[audio] = [...started];
      return playing;
    },
    onFirstAudio: (ms) => {
      atPlay.first = ms;
    },
  });
  assert.equal(SPEECH_LOOKAHEAD, 2);
  assert.equal(result.sent, 4);
  assert.equal(result.cancelled, false);
  assert.deepEqual(atPlay.a, ["a", "b", "c"]);
  assert.equal(atPlay.a.includes("d"), false);
  assert.deepEqual(atPlay.b, ["a", "b", "c", "d"]);
  assert.ok(atPlay.first >= 12);
  releasePlay();
});

test("stopping cancels sentences that have not played", async () => {
  let cancelled = false;
  const started = [];
  const played = [];
  const result = await runSpeechPipeline({
    sentences: ["one", "two", "three", "four"],
    synthesize: async (text) => {
      started.push(text);
      await delay(4);
      if (cancelled) throw new Error("stopped");
      return text;
    },
    play: (audio) => {
      played.push(audio);
      if (audio === "one") cancelled = true;
    },
    isCancelled: () => cancelled,
  });
  assert.deepEqual(played, ["one"]);
  assert.equal(result.cancelled, true);
  assert.equal(result.sent, 1);
  assert.equal(started.includes("four"), false);
});

test("a stop drops the queue and a later sentence does not resume", async () => {
  let cancelled = false;
  const played = [];
  let releaseTwo;
  const twoReady = new Promise((resolve) => {
    releaseTwo = resolve;
  });
  const result = await runSpeechPipeline({
    sentences: ["one", "two", "three"],
    synthesize: (text) => {
      if (text === "two") return twoReady.then(() => text);
      return Promise.resolve(text);
    },
    play: (audio) => {
      played.push(audio);
      cancelled = true;
    },
    isCancelled: () => cancelled,
  });
  assert.equal(result.cancelled, true);
  assert.equal(result.sent, 1);
  assert.deepEqual(played, ["one"]);
  releaseTwo();
  await delay(20);
  assert.deepEqual(played, ["one"]);

  const next = [];
  const again = await runSpeechPipeline({
    sentences: ["fresh"],
    synthesize: async (text) => text,
    play: (audio) => next.push(audio),
  });
  assert.deepEqual(next, ["fresh"]);
  assert.equal(again.cancelled, false);
  assert.deepEqual(played, ["one"]);
  assert.equal(userStopRequest(true).log, VOICE_STOPPED_LOG);
  assert.equal(userStopRequest(false).stop, false);
  assert.equal(stopControlVisible("talking"), true);
  assert.equal(stopControlVisible("idle"), false);
});

test("realtime factor is synth time divided by audio time", () => {
  assert.equal(Number(realtimeFactor(180, 430).toFixed(2)), 0.42);
  assert.equal(realtimeFactor(0, 0), 0);
});
