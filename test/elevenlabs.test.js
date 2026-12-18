import test from "node:test";
import assert from "node:assert/strict";
import { mergeSettings } from "../src/logic/settings.js";
import { splitSentences } from "../src/logic/speech-text.js";
import {
  ELEVEN_CREDIT_INTERVAL_MS,
  ELEVEN_OUTPUT,
  ELEVEN_VOICE_BRIAN,
  ELEVEN_VOICE_POSH,
  applySubscription,
  classifyElevenFailure,
  creditStatus,
  elevenKey,
  pcm16leToFloat,
  nextPlaybackStamp,
  redactSecret,
  speakWithEleven,
  speechProvider,
  stretchSpeech,
  createTimeStretch,
  voiceAnswerLog,
  firstByteBudget,
  kokoroSynthSpeed,
  sentenceVoiceLog,
} from "../src/logic/elevenlabs.js";

const KEY = "test-key-not-real";

function pcmBytes(values) {
  const bytes = new Uint8Array(values.length * 2);
  const view = new DataView(bytes.buffer);
  values.forEach((value, index) => view.setInt16(index * 2, value, true));
  return bytes;
}

function bodyFrom(chunks, { delayFirst = 0 } = {}) {
  let index = 0;
  return {
    getReader() {
      return {
        async read() {
          if (index === 0 && delayFirst) await new Promise((resolve) => setTimeout(resolve, delayFirst));
          if (index >= chunks.length) return { done: true, value: undefined };
          const value = chunks[index];
          index += 1;
          return { done: false, value };
        },
        cancel() {
          return Promise.resolve();
        },
      };
    },
  };
}

function jsonResponse(status, detail) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async text() {
      return JSON.stringify({ detail });
    },
    async json() {
      return detail;
    },
  };
}

function audioResponse(values, options) {
  return {
    ok: true,
    status: 200,
    body: bodyFrom([pcmBytes(values)], options),
    async text() {
      return "";
    },
  };
}

function scriptedFetch(handler) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const call = { url: String(url), init, index: calls.length };
    calls.push(call);
    return handler(call);
  };
  return { fetchImpl, calls };
}

function kokoroVoice(marker = 0.5) {
  const spoken = [];
  return {
    spoken,
    async kokoro(text) {
      spoken.push(text);
      return { samples: Float32Array.from([marker, marker]), sampleRate: 24000, synthMs: 5 };
    },
  };
}

test("ElevenLabs defaults, presets, and the key stay out of settings", () => {
  const { settings, warnings } = mergeSettings({});
  assert.equal(settings.tts.provider, "auto");
  assert.equal(settings.tts.elevenlabs.model, "eleven_flash_v2_5");
  assert.equal(settings.tts.elevenlabs.voiceId, ELEVEN_VOICE_BRIAN);
  assert.equal(settings.tts.elevenlabs.speed, 1);
  assert.equal(settings.tts.elevenlabs.playbackRate, 1);
  assert.equal(settings.tts.elevenlabs.firstByteMs, 3000);
  assert.equal(settings.tts.elevenlabs.voicePresets.some((item) => item.voiceId === ELEVEN_VOICE_POSH), true);
  assert.equal(JSON.stringify(settings).includes("ELEVENLABS_API_KEY"), false);
  assert.equal(warnings.length, 0);
  const clamped = mergeSettings({
    tts: { provider: "nope", elevenlabs: { speed: 3, playbackRate: 9, firstByteMs: 50 } },
  });
  assert.equal(clamped.settings.tts.provider, "auto");
  assert.equal(clamped.settings.tts.elevenlabs.speed, 1);
  assert.equal(clamped.settings.tts.elevenlabs.playbackRate, 1);
  assert.equal(clamped.settings.tts.elevenlabs.firstByteMs, 3000);
  assert.match(clamped.warnings.join(" "), /provider/);
  assert.equal(elevenKey({ ELEVENLABS_API_KEY: "  abc  " }), "abc");
  assert.equal(elevenKey({}), "");
  assert.equal(speechProvider(settings, { key: "abc" }), "elevenlabs");
  assert.equal(speechProvider(settings, { key: "" }), "kokoro");
  assert.equal(speechProvider({ tts: { provider: "kokoro" } }, { key: "abc" }), "kokoro");
  assert.equal(ELEVEN_CREDIT_INTERVAL_MS, 30 * 60 * 1000);
});

test("a stream plays PCM and does not leak the key", async () => {
  const { fetchImpl, calls } = scriptedFetch(() => audioResponse([0, 16384]));
  const played = [];
  const chunks = splitSentences("Pi is 3.14. Next sentence.");
  assert.deepEqual(chunks, ["Pi is 3.14.", "Next sentence."]);
  const result = await speakWithEleven({
    sentences: chunks,
    fetchImpl,
    key: KEY,
    speed: 1,
    kokoro: async () => {
      throw new Error("kokoro should not run");
    },
    play: (audio, index) => played.push({ index, samples: Array.from(audio.samples), text: chunks[index] }),
  });
  assert.equal(result.provider, "ElevenLabs");
  assert.equal(result.fallback, "");
  assert.equal(result.characters, chunks.join("").length);
  assert.deepEqual(played.map((item) => item.text), chunks);
  assert.equal(calls.length, 2);
  for (const call of calls) {
    assert.match(call.url, /\/stream\?output_format=pcm_24000/);
    assert.equal(call.url.includes(KEY), false);
    assert.equal(call.init.headers["xi-api-key"], KEY);
    const body = JSON.parse(call.init.body);
    assert.equal(body.model_id, "eleven_flash_v2_5");
    assert.equal(body.voice_settings.speed, 1);
    assert.equal(body.text === "Pi is 3.14." || body.text === "Next sentence.", true);
  }
  assert.equal(result.log.includes(KEY), false);
  assert.equal(redactSecret(`failed ${KEY}`, KEY).includes(KEY), false);
  const floats = pcm16leToFloat(pcmBytes([0, 16384, -32768]));
  assert.equal(floats[0], 0);
  assert.ok(Math.abs(floats[1] - 16384 / 32767) < 1e-6);
  assert.equal(floats[2], -1);
  assert.match(result.log, /Voice: ElevenLabs, \d+ characters\./);
  assert.equal(ELEVEN_OUTPUT, "pcm_24000");
});

test("the next sentences are requested before the first chunk finishes", async () => {
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const started = [];
  const { fetchImpl } = scriptedFetch(async (call) => {
    const body = JSON.parse(call.init.body);
    started.push(body.text);
    if (body.text === "a") {
      await gate;
    }
    return audioResponse([1000]);
  });
  const played = [];
  const pending = speakWithEleven({
    sentences: ["a", "b", "c", "d"],
    fetchImpl,
    key: KEY,
    lookahead: 2,
    kokoro: async (text) => ({ samples: Float32Array.of(1), sampleRate: 24000, text }),
    play: (audio) => played.push(audio),
  });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(started, ["a", "b", "c"]);
  release();
  const result = await pending;
  assert.equal(result.provider, "ElevenLabs");
  assert.equal(played.length, 4);
});

test("quota, a refused voice, a timeout, and a mid-answer failure use Kokoro", async () => {
  const voice = kokoroVoice();
  const quota = scriptedFetch(() => jsonResponse(401, { status: "quota_exceeded", message: "quota exceeded" }));
  const state = {};
  const first = await speakWithEleven({
    sentences: ["hello"],
    fetchImpl: quota.fetchImpl,
    key: KEY,
    state,
    kokoro: voice.kokoro,
    play: () => {},
  });
  assert.equal(first.provider, "Kokoro");
  assert.equal(first.fallback, "quota_exceeded");
  assert.equal(state.latch, "credits");
  assert.deepEqual(voice.spoken, ["hello"]);
  assert.equal(first.log.includes(KEY), false);
  const again = await speakWithEleven({
    sentences: ["again"],
    fetchImpl: quota.fetchImpl,
    key: KEY,
    state,
    kokoro: voice.kokoro,
    play: () => {},
  });
  assert.equal(again.fallback, "quota_exceeded");
  assert.equal(quota.calls.length, 1);

  const planCalls = [];
  const plan = await speakWithEleven({
    sentences: ["one"],
    voiceId: ELEVEN_VOICE_POSH,
    fetchImpl: async (url, init) => {
      planCalls.push(String(url));
      if (planCalls.length === 1) return jsonResponse(402, { status: "paid_plan_required", message: "paid plan required" });
      return audioResponse([800]);
    },
    key: KEY,
    state: {},
    kokoro: async () => {
      throw new Error("default voice should have worked");
    },
    play: () => {},
  });
  assert.equal(plan.provider, "ElevenLabs");
  assert.match(planCalls[0], new RegExp(ELEVEN_VOICE_POSH));
  assert.match(planCalls[1], new RegExp(ELEVEN_VOICE_BRIAN));
  assert.equal(planCalls.some((url) => url.includes(KEY)), false);

  const blocked = kokoroVoice(0.2);
  const refused = await speakWithEleven({
    sentences: ["two"],
    voiceId: ELEVEN_VOICE_POSH,
    fetchImpl: async () => jsonResponse(402, { message: "library voice is not allowed" }),
    key: KEY,
    state: {},
    kokoro: blocked.kokoro,
    play: () => {},
  });
  assert.equal(refused.provider, "Kokoro");
  assert.equal(refused.fallback, "plan_required");
  assert.deepEqual(blocked.spoken, ["two"]);

  const slow = kokoroVoice(0.3);
  const timed = await speakWithEleven({
    sentences: ["wait"],
    firstByteMs: 30,
    fetchImpl: async () => audioResponse([400], { delayFirst: 120 }),
    key: KEY,
    state: { launched: true },
    kokoro: slow.kokoro,
    play: () => {},
  });
  assert.equal(timed.fallback, "timeout");
  assert.deepEqual(slow.spoken, ["wait"]);

  const mid = kokoroVoice(0.4);
  const played = [];
  const mixed = await speakWithEleven({
    sentences: ["keep", "drop", "rest"],
    fetchImpl: async (url, init) => {
      const text = JSON.parse(init.body).text;
      if (text === "drop") return jsonResponse(429, { message: "rate limit" });
      return audioResponse([text === "keep" ? 2000 : 3000]);
    },
    key: KEY,
    state: {},
    kokoro: mid.kokoro,
    play: (audio) => played.push(audio.samples[0]),
  });
  assert.equal(mixed.provider, "ElevenLabs then Kokoro");
  assert.equal(mixed.fallback, "rate_limited");
  assert.deepEqual(mid.spoken, ["drop"]);
  assert.ok(played[0] > 0.05);
  assert.ok(played.at(-1) > 0.05);
  const offline = kokoroVoice(0.1);
  const dropped = await speakWithEleven({
    sentences: ["net"],
    fetchImpl: async () => {
      throw new Error(`connect ${KEY}`);
    },
    key: KEY,
    state: {},
    kokoro: offline.kokoro,
    play: () => {},
  });
  assert.equal(dropped.fallback, "network");
  assert.equal(dropped.log.includes(KEY), false);
  assert.deepEqual(offline.spoken, ["net"]);
  assert.equal(classifyElevenFailure(500, "nope").reason, "server");
  assert.equal(classifyElevenFailure(401, JSON.stringify({ detail: { status: "invalid_api_key" } })).latch, "auth");
});

test("a missing key never calls ElevenLabs", async () => {
  let called = 0;
  const voice = kokoroVoice();
  const result = await speakWithEleven({
    sentences: splitSentences("Hello there. How are you?"),
    fetchImpl: async () => {
      called += 1;
      return audioResponse([1]);
    },
    key: "",
    kokoro: voice.kokoro,
    play: () => {},
  });
  assert.equal(called, 0);
  assert.deepEqual(voice.spoken, ["Hello there.", "How are you?"]);
  assert.equal(result.fallback, "missing_key");
  assert.equal(result.log, voiceAnswerLog({ provider: "Kokoro", characters: result.characters, fallback: "missing_key" }));
  assert.equal(result.log.includes("ELEVEN"), false);
});

test("a timeout retries once and the next sentence tries ElevenLabs again", async () => {
  const voice = kokoroVoice(0.25);
  const calls = [];
  const lines = [];
  const result = await speakWithEleven({
    sentences: ["slow", "next"],
    firstByteMs: 40,
    state: { launched: true },
    fetchImpl: async (_url, init) => {
      const text = JSON.parse(init.body).text;
      calls.push(text);
      const slowAttempts = calls.filter((item) => item === "slow").length;
      if (text === "slow" && slowAttempts === 1) return audioResponse([100], { delayFirst: 80 });
      if (text === "slow") return audioResponse([100], { delayFirst: 80 });
      return audioResponse([1500]);
    },
    key: KEY,
    kokoro: voice.kokoro,
    log: (line) => lines.push(line),
    play: () => {},
  });
  assert.deepEqual(voice.spoken, ["slow"]);
  assert.equal(result.provider, "ElevenLabs then Kokoro");
  assert.equal(calls.filter((item) => item === "slow").length, 2);
  assert.equal(calls.includes("next"), true);
  assert.equal(lines.some((line) => line === "Voice: sentence 1 ElevenLabs timeout after 40 ms (retrying)"), true);
  assert.equal(lines.some((line) => line.startsWith("Voice: sentence 1 Kokoro, fallback=timeout")), true);
  assert.equal(lines.some((line) => line.startsWith("Voice: sentence 2 ElevenLabs first byte")), true);
  assert.equal(lines.join("\n").includes(KEY), false);
  assert.equal(kokoroSynthSpeed({ fallback: true, ttsSpeed: 1.35 }), 1);
  assert.equal(kokoroSynthSpeed({ fallback: false, ttsSpeed: 1.35 }), 1.35);
  assert.equal(firstByteBudget(3000, { cold: true }), 6000);
  assert.equal(firstByteBudget(8000, { cold: true }), 8000);
  assert.equal(firstByteBudget(3000), 3000);
  assert.equal(sentenceVoiceLog({ index: 2, firstByteMs: 312 }), "Voice: sentence 3 ElevenLabs first byte 312 ms");
});

test("the first sentence after launch waits longer than a later request", async () => {
  const calls = [];
  const result = await speakWithEleven({
    sentences: ["cold", "later"],
    firstByteMs: 50,
    state: {},
    fetchImpl: async (_url, init) => {
      const text = JSON.parse(init.body).text;
      calls.push(text);
      if (text === "cold") return audioResponse([900], { delayFirst: 80 });
      return audioResponse([900]);
    },
    key: KEY,
    kokoro: async () => {
      throw new Error("cold start should stay on ElevenLabs");
    },
    play: () => {},
  });
  assert.equal(result.provider, "ElevenLabs");
  assert.equal(calls.filter((item) => item === "cold").length, 1);
  const again = await speakWithEleven({
    sentences: ["warm"],
    firstByteMs: 40,
    state: { launched: true },
    fetchImpl: async () => audioResponse([900], { delayFirst: 80 }),
    key: KEY,
    kokoro: async (text) => ({ samples: Float32Array.of(0.2), sampleRate: 24000, text }),
    play: () => {},
  });
  assert.equal(again.fallback, "timeout");
});

test("credits warn at 90 percent and switch to the backup voice at the limit", () => {
  const reset = Date.UTC(2026, 2, 1) / 1000;
  const warn = creditStatus({ character_count: 900, character_limit: 1000, next_character_count_reset_unix: reset });
  assert.match(warn.line, /90%/);
  const empty = creditStatus({ character_count: 1000, character_limit: 1000, next_character_count_reset_unix: reset });
  assert.equal(empty.line, "Using backup voice until Mar 1");
  const state = {};
  applySubscription(state, { character_count: 1000, character_limit: 1000, next_character_count_reset_unix: reset });
  assert.equal(state.latch, "credits");
  applySubscription(state, { character_count: 10, character_limit: 1000, next_character_count_reset_unix: reset });
  assert.equal(state.latch, null);
  state.latch = "auth";
  applySubscription(state, { character_count: 10, character_limit: 1000 });
  assert.equal(state.latch, "auth");
});

test("a later streamed sentence is not logged as sentence 1", async () => {
  const lines = [];
  await speakWithEleven({
    sentences: ["Second."],
    indexOffset: 1,
    state: { launched: true },
    fetchImpl: async () => audioResponse([400]),
    key: KEY,
    kokoro: async () => ({ samples: Float32Array.of(0.1), sampleRate: 24000 }),
    log: (line) => lines.push(line),
    play: () => {},
  });
  assert.equal(lines.some((line) => line.startsWith("Voice: sentence 2 ElevenLabs first byte")), true);
});

test("short audio slices keep one playback rate instead of playing about twice as fast", () => {
  const stretch = createTimeStretch(1.25);
  const piece = 500;
  let total = 0;
  for (let count = 0; count < 4; count += 1) total += stretch.push(new Float32Array(piece).fill(0.2)).length;
  total += stretch.flush().length;
  const expected = Math.round((piece * 4) / 1.25);
  assert.ok(Math.abs(total - expected) < expected * 0.25, `got ${total}, expected about ${expected}`);
  const identity = createTimeStretch(1);
  const input = Float32Array.of(0.1, 0.2, 0.3);
  assert.equal(identity.push(input), input);
  assert.equal(identity.flush().length, 0);
});

test("playback rate keeps the pitch and the echo stamps stay in order", () => {
  const rate = 24000;
  const samples = new Float32Array(rate);
  for (let index = 0; index < samples.length; index += 1) samples[index] = Math.sin((2 * Math.PI * 200 * index) / rate);
  assert.equal(stretchSpeech(samples, 1), samples);
  const faster = stretchSpeech(samples, 1.25);
  assert.ok(faster.length < samples.length * 0.9);
  assert.ok(faster.length > samples.length * 0.6);
  let crossings = 0;
  let last = 0;
  const gaps = [];
  for (let index = Math.floor(faster.length * 0.25); index < Math.floor(faster.length * 0.75); index += 1) {
    if (faster[index - 1] <= 0 && faster[index] > 0) {
      if (last) gaps.push(index - last);
      last = index;
      crossings += 1;
    }
  }
  assert.ok(crossings > 8);
  const median = gaps.slice().sort((a, b) => a - b)[Math.floor(gaps.length / 2)];
  assert.ok(Math.abs(median - rate / 200) < 24, `period ${median}`);
  const first = nextPlaybackStamp(0, 400, 1000);
  const second = nextPlaybackStamp(first.next, 250, 1000);
  assert.equal(first.start, 1030);
  assert.equal(second.start, first.next);
  assert.equal(second.start < first.next + 1, true);
});
