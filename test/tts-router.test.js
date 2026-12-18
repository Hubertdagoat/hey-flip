import test from "node:test";
import assert from "node:assert/strict";
import { mergeSettings } from "../src/logic/settings.js";
import {
  QWEN_FAILURE_LIMIT,
  QWEN_FIRST_AUDIO_MS,
  TRAY_VOICES,
  chooseSentenceEngine,
  createQwenFlight,
  createSentenceRouter,
  runSerenaSentences,
  splitQwenChunks,
  trayVoicePlan,
} from "../src/logic/tts-router.js";

function audio(label) {
  return { samples: new Float32Array([1]), sampleRate: 24000, label };
}

test("Serena is the default voice when settings.json does not set one", () => {
  const { settings, warnings } = mergeSettings({});
  assert.equal(settings.voice, "serena");
  assert.equal(settings.qwenModel, "0.6B");
  assert.equal(settings.qwenSpeaker, "Aiden");
  const oldFile = mergeSettings({ voice: "serena" });
  assert.equal(oldFile.settings.qwenSpeaker, "Aiden");
  assert.deepEqual(oldFile.warnings, []);
  assert.equal(mergeSettings({ qwenSpeaker: "Ryan" }).settings.qwenSpeaker, "Ryan");
  assert.equal(mergeSettings({ qwenSpeaker: "serena" }).settings.qwenSpeaker, "Serena");
  const badSpeaker = mergeSettings({ qwenSpeaker: "Vivian" });
  assert.equal(badSpeaker.settings.qwenSpeaker, "Aiden");
  assert.ok(badSpeaker.warnings.some((line) => line.includes("qwenSpeaker")));
  assert.equal(mergeSettings({ qwenModel: "1.7B" }).settings.qwenModel, "1.7B");
  const badModel = mergeSettings({ qwenModel: "9B" });
  assert.equal(badModel.settings.qwenModel, "0.6B");
  assert.ok(badModel.warnings.some((line) => line.includes("qwenModel")));
  assert.equal(settings.qwenFirstAudioMs, 4000);
  assert.equal(mergeSettings({ qwenFirstAudioMs: 5500 }).settings.qwenFirstAudioMs, 5500);
  const bad = mergeSettings({ qwenFirstAudioMs: 50 });
  assert.equal(bad.settings.qwenFirstAudioMs, 4000);
  assert.ok(bad.warnings.some((line) => line.includes("qwenFirstAudioMs")));
  assert.equal(settings.tts.voice, "af_heart");
  assert.deepEqual(warnings, []);
  assert.equal(QWEN_FIRST_AUDIO_MS, 4000);
  assert.equal(QWEN_FAILURE_LIMIT, 2);
});

test("the tray voice menu maps Serena and Kokoro", () => {
  assert.deepEqual(TRAY_VOICES, [
    ["serena", "Qwen"],
    ["kokoro", "Kokoro"],
  ]);
  assert.deepEqual(trayVoicePlan("serena"), { voice: "serena", sidecar: "start" });
  assert.deepEqual(trayVoicePlan("Qwen (Aiden)"), { voice: "serena", sidecar: "start" });
  assert.deepEqual(trayVoicePlan("kokoro"), { voice: "kokoro", sidecar: "stop" });
});

test("a sentence falls back to Kokoro when Qwen is not ready, errors, or times out", async () => {
  const logs = [];
  let qwenCalls = 0;
  const router = createSentenceRouter({
    deadlineMs: 30,
    qwen: async () => {
      qwenCalls += 1;
      throw new Error("http-500");
    },
    kokoro: async () => audio("kokoro"),
    log: (line) => logs.push(line),
  });
  const notReady = await router.synthesize({
    text: "Hi.",
    index: 0,
    voice: "serena",
    sidecarReady: false,
  });
  assert.equal(notReady.label, "kokoro");
  assert.equal(qwenCalls, 0);
  assert.ok(logs.some((line) => line === "TTS fallback: qwen->kokoro reason=not-ready"));

  logs.length = 0;
  const failed = await router.synthesize({
    text: "Hi.",
    index: 1,
    voice: "serena",
    sidecarReady: true,
  });
  assert.equal(failed.label, "kokoro");
  assert.equal(qwenCalls, 1);
  assert.ok(logs.some((line) => line.includes("reason=http-500")));
  assert.ok(logs.some((line) => line.startsWith("TTS timing: engine=kokoro sentence=2 chars=3 ")));

  logs.length = 0;
  const slow = createSentenceRouter({
    deadlineMs: 20,
    qwen: () => new Promise(() => {}),
    kokoro: async () => audio("kokoro"),
    log: (line) => logs.push(line),
  });
  const timed = await slow.synthesize({
    text: "Wait.",
    index: 0,
    voice: "serena",
    sidecarReady: true,
  });
  assert.equal(timed.label, "kokoro");
  assert.ok(logs.some((line) => line.includes("reason=timeout")));
});

test("two Qwen failures latch to Kokoro until the sidecar is healthy", async () => {
  let qwenCalls = 0;
  let mode = "fail";
  const logs = [];
  const router = createSentenceRouter({
    deadlineMs: 50,
    qwen: async () => {
      qwenCalls += 1;
      if (mode === "fail") throw new Error("boom");
      return audio("qwen");
    },
    kokoro: async () => audio("kokoro"),
    log: (line) => logs.push(line),
  });
  await router.synthesize({ text: "One.", index: 0, voice: "serena", sidecarReady: true });
  await router.synthesize({ text: "Two.", index: 1, voice: "serena", sidecarReady: true });
  assert.equal(router.failures(), 2);
  const callsAfterLatch = qwenCalls;
  const latched = await router.synthesize({ text: "Three.", index: 2, voice: "serena", sidecarReady: true });
  assert.equal(latched.label, "kokoro");
  assert.equal(qwenCalls, callsAfterLatch);
  assert.ok(logs.some((line) => line.includes("reason=failure-latch")));
  router.markHealthy();
  assert.equal(router.failures(), 0);
  mode = "ok";
  const recovered = await router.synthesize({ text: "Four.", index: 3, voice: "serena", sidecarReady: true });
  assert.equal(recovered.label, "qwen");
  assert.equal(chooseSentenceEngine({ voice: "kokoro", sidecarReady: true, failures: 0 }).engine, "kokoro");
});

test("later Serena sentences are not late when the audio is ready before the listener", async () => {
  let clock = 0;
  const logs = [];
  const played = [];
  const long = { samples: new Float32Array(24000 * 5), sampleRate: 24000, label: "s1" };
  const next = { samples: new Float32Array(24000), sampleRate: 24000, label: "s2" };
  const result = await runSerenaSentences({
    sentences: ["one", "two"],
    sidecarReady: true,
    now: () => clock,
    sleep: async (ms) => {
      clock += ms;
    },
    qwen: async (text) => {
      clock += 100;
      return text === "one" ? long : next;
    },
    kokoro: async () => {
      throw new Error("kokoro should not run");
    },
    play: (audio) => played.push(audio.label),
    log: (line) => logs.push(line),
    speaker: "Ryan",
  });
  assert.equal(result.cancelled, false);
  assert.deepEqual(played, ["s1", "s2"]);
  const first = logs.find((line) => line.startsWith("TTS timing: engine=qwen sentence=1"));
  const second = logs.find((line) => line.startsWith("TTS timing: engine=qwen sentence=2"));
  assert.match(first, /firstAudioMs=100 waitMs=100 speaker=Ryan/);
  assert.match(second, /firstAudioMs=100 waitMs=0/);
  assert.equal(long.synthMs, 100);
  assert.equal(next.synthMs, 100);
});

test("a timed-out Qwen sentence is spoken by Kokoro and the late audio is discarded", async () => {
  const logs = [];
  const played = [];
  const calls = [];
  let releaseLate;
  const late = new Promise((resolve) => {
    releaseLate = () => resolve({ samples: new Float32Array([9]), sampleRate: 24000, label: "late" });
  });
  let ensureCalls = 0;
  const running = runSerenaSentences({
    sentences: ["one", "two"],
    sidecarReady: true,
    deadlineMs: 20,
    qwen: (text) => {
      calls.push(text);
      if (text === "one") return late;
      return Promise.resolve({ samples: new Float32Array([2]), sampleRate: 24000, label: "qwen-two" });
    },
    ensureKokoro: async () => {
      ensureCalls += 1;
      return true;
    },
    kokoro: async () => ({ samples: new Float32Array([1]), sampleRate: 24000, label: "kokoro" }),
    play: (audio) => played.push(audio.label),
    log: (line) => logs.push(line),
  });
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.deepEqual(calls, ["one"]);
  releaseLate();
  const result = await running;
  assert.equal(result.sent, 2);
  assert.equal(played.includes("late"), false);
  assert.ok(played.includes("kokoro"));
  assert.ok(logs.some((line) => line.includes("reason=slow")));
  assert.equal(result.failures, 0);
  assert.deepEqual(calls, ["one"]);
  assert.ok(logs.some((line) => line.includes("waitMs=")));
  assert.ok(ensureCalls >= 1);
});

test("a slow Serena sentence keeps the rest of that answer on Kokoro, then the next answer tries Qwen", async () => {
  const calls = [];
  const qwen = (text) => {
    calls.push(text);
    if (text.startsWith("Slow")) return new Promise(() => {});
    return Promise.resolve({ samples: new Float32Array([1]), sampleRate: 24000 });
  };
  const kokoro = async () => ({ samples: new Float32Array([1]), sampleRate: 24000 });
  const first = await runSerenaSentences({
    sentences: ["Slow sentence.", "Next sentence."],
    sidecarReady: true,
    deadlineMs: 15,
    qwen,
    kokoro,
    play: () => {},
    log: () => {},
  });
  assert.equal(first.failures, 0);
  assert.deepEqual(calls, ["Slow sentence."]);
  const second = await runSerenaSentences({
    sentences: ["Fresh answer."],
    sidecarReady: true,
    initialFailures: first.failures,
    deadlineMs: 50,
    qwen,
    kokoro,
    play: () => {},
    log: () => {},
  });
  assert.deepEqual(calls, ["Slow sentence.", "Fresh answer."]);
  assert.equal(second.failures, 0);
});

test("a server error counts toward the crash latch, and slowness does not", async () => {
  let fail = true;
  const calls = [];
  const run = (text) => runSerenaSentences({
    sentences: [text, "rest of the answer"],
    sidecarReady: true,
    deadlineMs: 50,
    qwen: async (chunk) => {
      calls.push(chunk);
      if (fail) throw new Error("http-500");
      return { samples: new Float32Array([1]), sampleRate: 24000 };
    },
    kokoro: async () => ({ samples: new Float32Array([1]), sampleRate: 24000 }),
    play: () => {},
    log: () => {},
  });
  const first = await run("Boom one.");
  assert.equal(first.failures, 1);
  assert.deepEqual(calls, ["Boom one."]);
  const second = await runSerenaSentences({
    sentences: ["Boom two."],
    sidecarReady: true,
    initialFailures: first.failures,
    deadlineMs: 50,
    qwen: async (chunk) => {
      calls.push(chunk);
      throw new Error("timeout");
    },
    kokoro: async () => ({ samples: new Float32Array([1]), sampleRate: 24000 }),
    play: () => {},
    log: () => {},
  });
  assert.equal(second.failures, 2);
  calls.length = 0;
  await runSerenaSentences({
    sentences: ["Should stay on Kokoro."],
    sidecarReady: true,
    initialFailures: second.failures,
    qwen: async (chunk) => {
      calls.push(chunk);
      return { samples: new Float32Array([1]), sampleRate: 24000 };
    },
    kokoro: async () => ({ samples: new Float32Array([1]), sampleRate: 24000 }),
    play: () => {},
    log: () => {},
  });
  assert.deepEqual(calls, []);
});

test("Qwen text is split so the first chunk is short", () => {
  const sentence = "Let me check on her current condition, she was taken to a hospital this morning and the doctors expect a long recovery overnight.";
  const chunks = splitQwenChunks(sentence, { first: true });
  assert.equal(chunks[0], "Let me check on her current condition,");
  assert.ok(chunks.every((chunk) => chunk.length <= 120));
  assert.equal(splitQwenChunks("Short line.", { first: true }).join(" "), "Short line.");
  const huge = `${"word ".repeat(40).trim()}.`;
  const capped = splitQwenChunks(huge, { first: false });
  assert.ok(capped.length > 1);
  assert.ok(capped.every((chunk) => chunk.length <= 120));
});

test("the first Qwen request is the short opening chunk", async () => {
  const calls = [];
  const result = await runSerenaSentences({
    sentences: ["Let me check on her current condition, she was taken to a hospital this morning and the doctors expect a long recovery overnight."],
    sidecarReady: true,
    qwen: async (text) => {
      calls.push(text);
      return { samples: new Float32Array([1]), sampleRate: 24000 };
    },
    kokoro: async () => {
      throw new Error("kokoro should not run");
    },
    play: () => {},
    log: () => {},
  });
  assert.equal(result.sent, calls.length);
  assert.equal(calls[0], "Let me check on her current condition,");
  assert.ok(calls.length > 1);
  assert.ok(calls.every((chunk) => chunk.length <= 120));
});

test("a server error after the listener gave up still counts, and slowness does not", async () => {
  let crashes = 0;
  let rejectLate;
  const late = new Promise((_, reject) => {
    rejectLate = reject;
  });
  const running = runSerenaSentences({
    sentences: ["Slow one.", "Still this answer."],
    sidecarReady: true,
    deadlineMs: 15,
    onServerFailure: () => {
      crashes += 1;
    },
    qwen: (text) => {
      if (text.startsWith("Slow")) return late;
      return Promise.resolve({ samples: new Float32Array([1]), sampleRate: 24000 });
    },
    kokoro: async () => ({ samples: new Float32Array([1]), sampleRate: 24000 }),
    play: () => {},
    log: () => {},
  });
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(crashes, 0);
  rejectLate(new Error("http-500"));
  const result = await running;
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(result.failures, 0);
  assert.equal(crashes, 1);
});

test("an abandoned Qwen request starts the next answer on Kokoro with no wait", async () => {
  const flight = createQwenFlight();
  let release;
  const hung = new Promise((resolve) => {
    release = resolve;
  });
  flight.track(hung);
  assert.equal(flight.busy(), true);
  const calls = [];
  const logs = [];
  const started = Date.now();
  const result = await runSerenaSentences({
    sentences: ["New answer here.", "And the rest."],
    qwenBusy: flight.busy(),
    deadlineMs: 4000,
    qwen: async (text) => {
      calls.push(text);
      return { samples: new Float32Array([1]), sampleRate: 24000 };
    },
    kokoro: async () => ({ samples: new Float32Array([1]), sampleRate: 24000 }),
    play: () => {},
    log: (line) => logs.push(line),
  });
  assert.ok(Date.now() - started < 1000);
  assert.deepEqual(calls, []);
  assert.equal(logs[0], "TTS fallback: qwen->kokoro reason=busy");
  assert.equal(result.failures, 0);
  assert.equal(result.sent, 2);
  release({ samples: new Float32Array([1]), sampleRate: 24000 });
  await hung;
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(flight.busy(), false);
});

test("a sentence with no audio leaves the rest of the answer to be spoken", async () => {
  const result = await runSerenaSentences({
    sentences: ["Hello there.", "Second sentence."],
    sidecarReady: true,
    qwen: async () => ({ samples: new Float32Array(0), sampleRate: 24000 }),
    kokoro: async () => ({ samples: new Float32Array([1]), sampleRate: 24000 }),
    play: () => {},
    log: () => {},
  });
  assert.equal(result.error?.message, "a sentence came back with no audio");
  assert.match(result.remainder, /Hello there/);
  assert.match(result.remainder, /Second sentence/);
  assert.equal(result.sent, 0);
});

test("Kokoro fallback does not run when Kokoro failed to load", async () => {
  const result = await runSerenaSentences({
    sentences: ["one"],
    sidecarReady: false,
    qwen: async () => {
      throw new Error("should not be called");
    },
    ensureKokoro: async () => false,
    kokoro: async () => {
      throw new Error("kokoro audio");
    },
    play: () => {},
    log: () => {},
  });
  assert.equal(result.error?.message, "Kokoro failed to load");
  assert.equal(result.sent, 0);
});
