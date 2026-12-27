import test from "node:test";
import assert from "node:assert/strict";
import { createAskFlow } from "../src/logic/ask-flow.js";
import { mergeSettings } from "../src/logic/settings.js";
import {
  ELEVEN_API,
  ELEVEN_WARM_INTERVAL_MS,
  ELEVEN_WARM_USABLE_MS,
  createElevenWarm,
  streamSentence,
  ttsConnectLog,
} from "../src/logic/elevenlabs.js";

function pcmBytes(values) {
  const bytes = new Uint8Array(values.length * 2);
  const view = new DataView(bytes.buffer);
  values.forEach((value, index) => view.setInt16(index * 2, value, true));
  return bytes;
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function speechResponse() {
  return {
    ok: true,
    body: {
      getReader() {
        let sent = false;
        return {
          async read() {
            if (sent) return { done: true };
            await delay(8);
            sent = true;
            return { done: false, value: pcmBytes([1000, -1000]) };
          },
        };
      },
    },
  };
}

test("the warm GET repeats until handoff, and handoff waits only for the one in flight", async () => {
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  let calls = 0;
  let blocked = true;
  const warm = createElevenWarm({
    intervalMs: 200,
    fetchImpl: async () => {
      calls += 1;
      if (blocked && calls === 1) await gate;
      return { ok: true, status: 200, text: async () => "" };
    },
  });
  warm.start();
  await delay(30);
  assert.equal(calls, 1);
  let handed = false;
  const waiting = warm.handoff().then(() => {
    handed = true;
  });
  await delay(30);
  assert.equal(handed, false);
  assert.equal(calls, 1);
  release();
  await waiting;
  assert.equal(handed, true);
  const afterStop = calls;
  await delay(500);
  assert.equal(calls, afterStop);

  calls = 0;
  const repeating = createElevenWarm({
    intervalMs: 200,
    fetchImpl: async () => {
      calls += 1;
      return { ok: true, status: 200, text: async () => "" };
    },
  });
  repeating.start();
  await delay(1100);
  await repeating.handoff();
  assert.ok(calls >= 4, `expected several warm GETs, got ${calls}`);
});

test("a warm is a keyless GET, and a failure stays on the cold path", async () => {
  assert.ok(ELEVEN_WARM_INTERVAL_MS <= 2500);
  assert.equal(ELEVEN_WARM_USABLE_MS, 3500);
  const calls = [];
  const warm = createElevenWarm({
    intervalMs: 60_000,
    fetchImpl: async (url, init) => {
      calls.push({
        url: String(url),
        method: init.method,
        key: init.headers?.["xi-api-key"],
        body: init.body,
      });
      return { ok: false, status: 404, text: async () => "missing" };
    },
  });
  warm.start();
  await delay(20);
  await warm.handoff();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, "GET");
  assert.equal(calls[0].key, undefined);
  assert.equal(calls[0].body, undefined);
  assert.equal(calls[0].url, `${ELEVEN_API}/`);
  assert.equal(calls[0].url.includes("text-to-speech"), false);
  assert.equal(warm.usable(), true);
  assert.equal(warm.usable(Date.now() + 4000), false);

  const failed = createElevenWarm({
    intervalMs: 60_000,
    fetchImpl: async () => {
      throw new Error("down");
    },
  });
  failed.start();
  await delay(20);
  await failed.handoff();
  assert.equal(failed.usable(), false);
});

test("the speech POST waits for the warm GET and logs warm only while that socket should be open", async () => {
  let releaseWarm;
  const gate = new Promise((resolve) => {
    releaseWarm = resolve;
  });
  const order = [];
  const warm = createElevenWarm({
    intervalMs: 60_000,
    fetchImpl: () => gate.then(() => {
      order.push("warm-done");
      return { ok: false, status: 404, text: async () => "" };
    }),
  });
  warm.start();
  await delay(10);
  let posted = false;
  const timings = [];
  const spoken = streamSentence({
    fetchImpl: async (_url, init) => {
      order.push("post");
      posted = true;
      assert.equal(init.method, "POST");
      assert.equal(JSON.parse(init.body).text, "Yes, it's authentic.");
      await delay(12);
      return speechResponse();
    },
    key: "test-key-not-real",
    voiceId: "voice",
    text: "Yes, it's authentic.",
    beforeFetch: () => warm.handoff(),
    warm: () => warm.usable(),
    onTiming: (info) => timings.push(info),
    onChunk() {},
  });
  await delay(20);
  assert.equal(posted, false);
  releaseWarm();
  await spoken;
  assert.deepEqual(order, ["warm-done", "post"]);
  assert.equal(timings.length, 1);
  assert.equal(timings[0].warm, true);
  assert.ok(timings[0].connectMs >= 8);
  assert.ok(timings[0].audioMs >= 4);
  assert.equal(
    ttsConnectLog(timings[0]),
    `Timing: TTS connect ${timings[0].connectMs} ms (warm), first audio ${timings[0].audioMs} ms`,
  );
  assert.equal(warm.usable(Date.now() + 3600), false);

  const cold = [];
  await streamSentence({
    fetchImpl: async () => speechResponse(),
    key: "test-key-not-real",
    voiceId: "voice",
    text: "Yes.",
    warm: false,
    onTiming: (info) => cold.push(ttsConnectLog(info)),
    onChunk() {},
  });
  assert.match(cold[0], /^Timing: TTS connect \d+ ms \(cold\), first audio \d+ ms$/);
});

test("thinking starts the speech warm, and the first sentence stops it", async () => {
  const settings = mergeSettings({ qaProvider: "claude" }).settings;
  const marks = [];
  const flow = createAskFlow({
    onAnswerStart: () => marks.push("start"),
    onSpeechStart: () => marks.push("speech"),
    onAnswerEnd: () => marks.push("end"),
    transcribe: async () => "is this real",
    capture: async (targets) => targets.map((item) => ({ monitor: item.number, data: "img" })),
    answer: async ({ onSentence }) => {
      assert.deepEqual(marks, ["start"]);
      onSentence("Yes, it's authentic.");
      return { text: "Yes, it's authentic." };
    },
    speak: {
      async speak() {},
      async stop() {},
      stream() {
        return {
          sentence() {},
          async finish() {},
          stop() {},
        };
      },
    },
    loadContext: () => ({
      settings,
      numbered: [{ number: 1, display: { id: 1, bounds: { x: 0, y: 0, width: 800, height: 600 } } }],
      cursor: { x: 10, y: 10 },
    }),
    onState: () => {},
  });
  await flow.submit({ pcm: new Int16Array(8000).fill(1000), sampleRate: 16000, peakRms: 0.2 });
  assert.deepEqual(marks, ["start", "speech", "end"]);
});
